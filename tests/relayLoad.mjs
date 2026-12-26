/** Exercise multiple simultaneous matches using the real server on loopback.
 * This measures forwarding, independent of the game's renderer and WebRTC. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { io } from 'socket.io-client';
import { createGameServer } from '../server.js';
import { PROTOCOL_VERSION as protocol } from '../shared/protocol.js';

const rooms = 12,
  hz = 30,
  seconds = 15,
  ticks = seconds * hz;
const sockets = [];

async function serve() {
  const game = createGameServer({ leaderboardFile: null, origins: 'http://127.0.0.1' });
  game.server.listen(0, '127.0.0.1');
  await once(game.server, 'listening');
  parentPort.postMessage(game.server.address().port);
  parentPort.on('message', async (command) => {
    if (command === 'stop') {
      await game.close();
      parentPort.close();
      return;
    }
    parentPort.postMessage({
      rooms: game.party.rooms.size,
      clients: game.io.engine.clientsCount,
      drops: Object.fromEntries(game.party.drops),
      throttled: Object.fromEntries(game.party.throttled),
    });
  });
}

function expectEvent(socket, name, matches = () => true) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off(name, receive);
      reject(new Error('Timed out waiting for ' + name));
    }, 6000);
    function receive(data) {
      if (!matches(data)) return;
      clearTimeout(timeout);
      socket.off(name, receive);
      resolve(data);
    }
    socket.on(name, receive);
  });
}

function measure(samples) {
  samples.sort((a, b) => a - b);
  const at = (q) => +samples[Math.floor((samples.length - 1) * q)].toFixed(2);
  return { deliveries: samples.length, medianMs: at(0.5), p95Ms: at(0.95), p99Ms: at(0.99) };
}

async function createRoom(port, index, stats) {
  const players = Array.from({ length: 4 }, () => {
    const p = io('http://127.0.0.1:' + port, {
      autoConnect: false,
      reconnection: false,
      forceNew: true,
      transports: ['websocket'],
      extraHeaders: { Origin: 'http://127.0.0.1' },
    });
    sockets.push(p);
    return p;
  });
  const [host, ...guests] = players;
  const everyone = (name) => Promise.all(players.map((p) => expectEvent(p, name)));
  const connecting = everyone('connect');
  for (const p of players) p.connect();
  await connecting;
  const created = expectEvent(host, 'room-created');
  host.emit('host-create-room', { protocol, arena: index % 2 ? 'pit' : 'data_core' });
  const { roomCode } = await created;
  await Promise.all(
    guests.map((p) => {
      const joined = expectEvent(p, 'joined-room');
      p.emit('client-join-room', { protocol, roomCode });
      return joined;
    }),
  );
  const targets = guests.map((p) => p.id);
  let epoch = 0;
  // Each pilot has an independent stream in each direction. Delayed data
  // from the first round must never become part of the rematch.
  const streams = Array.from({ length: guests.length * 2 }, () => ({ last: -1, count: 0 }));
  function receive(channel, seq, sentAt, samples, receivedEpoch) {
    assert.equal(receivedEpoch, epoch);
    const stream = streams[channel];
    assert.ok(seq > stream.last && seq < ticks, 'Duplicate or reordered packet');
    stream.last = seq;
    stream.count++;
    samples.push(performance.now() - sentAt);
  }
  guests.forEach((p, i) =>
    p.on('host-state-update', (packet) => {
      const { state } = packet;
      assert.equal(state.readUInt32LE(0), index, 'Snapshot reached a different room');
      receive(i, state.readUInt32LE(4), state.readDoubleLE(8), stats.snapshots, packet.epoch);
      stats.bytes += state.length;
    }),
  );
  host.on('client-state-update', (packet) => {
    const { state, playerId } = packet;
    assert.equal(playerId, targets[state.pilot]);
    assert.equal(state.index, index, 'Input reached a different room');
    receive(guests.length + state.pilot, state.seq, state.at, stats.inputs, packet.epoch);
  });
  return {
    async start() {
      const ready = expectEvent(host, 'lobby-state', (s) => s.players.every((p) => p.ready));
      for (const p of guests) p.emit('lobby-set', { roomCode, ready: true });
      await ready;
      const running = everyone('game-started');
      host.emit('start-game', { roomCode });
      const states = await running;
      assert.ok(states[0].epoch > epoch);
      epoch = states[0].epoch;
      for (const s of states) {
        assert.equal(s.epoch, epoch);
        assert.equal(s.players.find((p) => p.isHost)?.connectionId, host.id);
      }
      for (const stream of streams) {
        stream.last = -1;
        stream.count = 0;
      }
    },
    tick(seq) {
      const checkpoint = seq % hz === 0;
      if (checkpoint)
        for (const p of players)
          p.emit('seat-live', { roomCode, epoch, visible: true, synced: true });
      // Relay frames are opaque. Use one large checkpoint per second and
      // a room, sequence and sender timestamp inside every binary payload.
      const state = Buffer.alloc(checkpoint ? 49152 : 8192);
      state.writeUInt32LE(index, 0);
      state.writeUInt32LE(seq, 4);
      state.writeDoubleLE(performance.now(), 8);
      host.emit('host-update', { roomCode, state, epoch, checkpoint, targets });
      guests.forEach((p, pilot) =>
        p.emit('client-update', {
          roomCode,
          epoch,
          state: {
            index,
            seq,
            pilot,
            at: performance.now(),
            x: 0.8,
            z: 0.6,
            steps: [{ x: 1.25, z: -6.77, ms: 17 }],
          },
        }),
      );
    },
    async finish() {
      const finished = Promise.all(
        guests.map((p) =>
          expectEvent(p, 'game-event', (e) => e.eventType === 'victory' && e.data.index === index),
        ),
      );
      host.emit('sync-game-event', { roomCode, epoch, eventType: 'victory', data: { index } });
      await finished;
      // State updates can coalesce on a busy connection. Do not let the
      // aggregate average conceal a stalled player.
      for (const stream of streams)
        assert.ok(stream.count >= 0.99 * ticks, 'Lost over 1% of a stream');
      const back = everyone('party-returned');
      host.emit('return-lobby', { roomCode, epoch });
      for (const s of await back) {
        assert.equal(s.started, false);
        assert.equal(s.players.length, players.length);
        assert.equal(s.roomCode, roomCode);
      }
    },
    async leave() {
      for (const p of guests) {
        const left = expectEvent(host, 'player-left', (d) => d.playerId === p.id);
        p.emit('leave-room', { roomCode });
        await left;
        p.disconnect();
      }
      host.emit('leave-room', { roomCode });
      host.disconnect();
    },
  };
}

async function run() {
  const server = new Worker(new URL(import.meta.url));
  const message = async () =>
    (await once(server, 'message', { signal: AbortSignal.timeout(10000) }))[0];
  async function check(roomCount) {
    const reply = message();
    server.postMessage('status');
    assert.deepEqual(await reply, {
      rooms: roomCount,
      clients: roomCount * 4,
      drops: {},
      throttled: {},
    });
  }
  try {
    const port = await message();
    const stats = {};
    const parties = await Promise.all(
      Array.from({ length: rooms }, (_, i) => createRoom(port, i, stats)),
    );
    for (let round = 1; round <= 2; round++) {
      Object.assign(stats, { snapshots: [], inputs: [], bytes: 0 });
      await Promise.all(parties.map((p) => p.start()));
      await check(rooms);
      const start = performance.now();
      for (let seq = 0; seq < ticks; seq++) {
        if (seq) await wait(Math.max(0, start + (seq * 1000) / hz - performance.now()));
        for (const p of parties) p.tick(seq);
      }
      await wait(150);
      await Promise.all(parties.map((p) => p.finish()));
      await check(rooms);
      console.log(
        'Round',
        round,
        rooms,
        'rooms,',
        rooms * 3 * ticks,
        'expected deliveries each way,',
        ((stats.bytes * 8) / (seconds * 1e6)).toFixed(1),
        'Mbps snapshot payload',
      );
      console.table({ snapshots: measure(stats.snapshots), inputs: measure(stats.inputs) });
    }
    await Promise.all(parties.map((p) => p.leave()));
    await wait(250);
    await check(0);
    console.log('✓ All parties completed a rematch. No rooms or clients remain.');
  } finally {
    for (const p of sockets) p.disconnect();
    if (server.threadId !== -1) {
      const closed = once(server, 'exit', { signal: AbortSignal.timeout(3000) });
      server.postMessage('stop');
      await closed.catch(() => server.terminate());
    }
  }
}

if (isMainThread) await run();
else await serve();
