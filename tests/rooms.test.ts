import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { io, type Socket } from 'socket.io-client';
import { createGameServer } from '../server.js';
import { clientAddress } from '../server/http.js';
import {
  MAX_SNAPSHOT_BYTES,
  PROTOCOL_VERSION as protocol,
  RATE_LIMITS,
} from '../shared/protocol.js';

type Seat = {
  roomCode: string;
  token: string;
  seatId: string;
  hostId: string;
  reloadKey?: string;
  pollFrame?: number;
};
type Lobby = {
  epoch: number;
  players: {
    slot: number;
    isHost: boolean;
    connectionId: string;
    online: boolean;
    reservation?: number;
    ready: boolean;
    name: string;
  }[];
  started: boolean;
};

function next<T>(
  client: Socket,
  name: string,
  match: (value: T) => boolean = () => true,
): Promise<T> {
  return new Promise((resolve, reject) => {
    function handler(value: T) {
      if (!match(value)) return;
      clearTimeout(timer);
      client.off(name, handler);
      resolve(value);
    }
    const timer = setTimeout(() => {
      client.off(name, handler);
      reject(new Error('Timed out waiting for ' + name));
    }, 2400);
    client.on(name, handler);
  });
}
async function rig(t: TestContext, options = {}, pollingHost = false) {
  const game = createGameServer({
    leaderboardFile: null,
    failoverMs: 200,
    rejoinMs: 1600,
    ...options,
  });
  const clients: Socket[] = [];
  t.after(async () => {
    for (const c of clients) c.disconnect();
    await game.close();
  });
  game.server.listen(0, '127.0.0.1');
  await once(game.server, 'listening');
  const { port } = game.server.address() as { port: number };
  const url = 'http://127.0.0.1:' + port;
  async function connect(transport = 'websocket', inline = false) {
    const socket = io(url, {
      transports: [transport],
      auth: inline ? { pollFrame: 1 } : {},
      forceNew: true,
      reconnection: false,
    });
    clients.push(socket);
    await next(socket, 'connect');
    return socket;
  }
  const host = pollingHost ? await connect('polling', true) : await connect();
  const welcome = next<Seat>(host, 'room-created');
  host.emit('host-create-room', { protocol, name: 'Alpha', corruption: 6, character: 'cypher' });
  const owner = await welcome;
  assert.match(owner.roomCode, /^[A-HJ-NP-Z2-9]{4}$/);
  const { roomCode } = owner;
  async function join(name = 'Beta', transport = 'websocket', inline = false) {
    const client = await connect(transport, inline);
    const welcome = next<Seat>(client, 'joined-room');
    client.emit('client-join-room', { protocol, roomCode: roomCode.toLowerCase(), name });
    const seat = await welcome;
    const ready = next<Lobby>(host, 'lobby-state', (lobby) =>
      lobby.players.some((p) => p.connectionId === seat.seatId && p.ready),
    );
    client.emit('lobby-set', { roomCode, ready: true });
    await ready;
    return { client, seat };
  }
  async function start() {
    const ready = next<Lobby>(host, 'game-started');
    host.emit('start-game', { roomCode });
    return ready;
  }
  return { game, url, connect, host, owner, roomCode, join, start };
}

test('four separate seats, code normalization, readiness, version and capacity gates', async (t) => {
  const { host, connect, join, roomCode, start, owner } = await rig(t);
  const readyRequired = next(host, 'start-rejected');
  host.emit('start-game', { roomCode });
  await readyRequired;
  const other = await connect();
  const mismatch = next<{ message: string }>(other, 'join-error');
  other.emit('client-join-room', { roomCode, protocol: 1 });
  assert.match((await mismatch).message, /versions/);
  const { client } = await join('Alpha 2');
  await join('Third');
  await join('Fourth');
  const full = next<{ message: string }>(other, 'join-error');
  other.emit('client-join-room', { roomCode, protocol });
  assert.match((await full).message, /full/);
  const roster = next<Lobby>(host, 'lobby-state', (l) => l.players.some((p) => !p.ready));
  client.emit('lobby-set', { roomCode, ready: false });
  await roster;
  const missing = next(host, 'start-rejected');
  host.emit('start-game', { roomCode });
  await missing;
  const updated = next<Lobby>(host, 'lobby-state', (l) => l.players.every((p) => p.ready));
  client.emit('lobby-set', { roomCode, ready: true });
  await updated;
  const lobby = await start();
  assert.equal(lobby.players.length, 4);
  assert.deepEqual(
    lobby.players.map((p) => p.slot),
    [0, 1, 2, 3],
  );
  assert.equal(lobby.players.filter((p) => p.isHost).length, 1);
  assert.ok(!JSON.stringify(lobby).includes(owner.token));
  const inGame = next<{ message: string }>(other, 'join-error');
  other.emit('client-join-room', { roomCode, protocol });
  assert.match((await inGame).message, /progress/);
});

test('duplicate callsigns keep distinct badges and a replacement takes only the open slot', async (t) => {
  const { host, join, roomCode, start } = await rig(t);
  const first = await join('Alpha');
  const second = await join('Alpha');
  const third = await join('Alpha');
  const left = next<Lobby>(host, 'lobby-state', (l) => l.players.length === 3);
  first.client.emit('leave-room', { roomCode });
  assert.deepEqual(
    (await left).players.map((p) => p.slot),
    [0, 2, 3],
  );
  const replacement = await join('Alpha');
  const lobby = await start();
  assert.deepEqual(
    lobby.players.map((p) => p.slot),
    [0, 2, 3, 1],
  );
  assert.ok(lobby.players.every((p) => p.name === 'Alpha'));
  assert.deepEqual(
    lobby.players.slice(1).map((p) => p.connectionId),
    [second.seat.seatId, third.seat.seatId, replacement.seat.seatId],
  );
});

test('binary targeted snapshots, guest to host inputs and isolated game events', async (t) => {
  const { host, join, roomCode, start, game, connect } = await rig(t);
  const a = await join();
  const b = await join('C');
  const outsider = await connect();
  await start();
  const leaked: string[] = [];
  for (const [c, event] of [
    [b.client, 'host-state-update'],
    [b.client, 'game-event'],
    [a.client, 'game-event'],
  ] as const) {
    c.on(event, () => leaked.push(event));
  }
  outsider.emit('sync-game-event', { roomCode, eventType: 'victory' });
  outsider.emit('host-update', { roomCode, state: { seq: 99 } });
  outsider.emit('client-update', { roomCode, state: { seq: 99 } });
  outsider.emit('lobby-set', null);
  a.client.emit('host-update', { roomCode, state: { seq: 100 } });
  a.client.emit('sync-game-event', { roomCode, eventType: 'game-over' });
  const input = next<{ playerId: string; state: { seq: number } }>(host, 'client-state-update');
  a.client.emit('client-update', { roomCode, state: { seq: 1 } });
  assert.deepEqual((await input).state, { seq: 1 });
  const frame = Buffer.from([1, 2, 3, 4]);
  const packet = next<{ state: Buffer }>(a.client, 'host-state-update');
  host.emit('host-update', { roomCode, targets: [a.seat.seatId], state: frame });
  assert.deepEqual((await packet).state, frame);
  const hit = next<{ data: { n: number } }>(a.client, 'game-event');
  host.emit('direct-event', {
    roomCode,
    targetId: a.seat.seatId,
    eventType: 'credits',
    data: { n: 12 },
  });
  assert.equal((await hit).data.n, 12);
  const barrier = next(b.client, 'net-pong');
  b.client.emit('net-ping', { at: 10 });
  await barrier;
  assert.deepEqual(leaked, ['game-event']);
  assert.equal(game.party.drops.get('host-update/role'), 1);
  assert.equal(game.party.drops.get('client-update/membership'), 1);
  assert.equal(game.party.drops.get('lobby-set/payload'), 1);
  assert.equal(game.party.rooms.get(roomCode).ended, false);
});

test('a burst of delayed inputs and snapshots sheds old frames without losing either pilot', async (t) => {
  const { host, owner, roomCode, join, start, game } = await rig(t);
  const { client, seat } = await join();
  const { epoch } = await start();
  const room = game.party.rooms.get(roomCode);
  // A stalled reader can see several seconds of otherwise regular packets
  // at one instant. Freeze the arrival clock, not Socket.IO's timers.
  let now = performance.now();
  t.mock.method(performance, 'now', () => now);
  for (const [sender, name] of [
    [client, 'client-update'],
    [host, 'host-update'],
    [host, 'host-checkpoint'],
  ] as const) {
    const budget = RATE_LIMITS[name];
    const response = next(sender, 'net-pong');
    for (let seq = 0; seq < budget * 5; seq++)
      sender.emit(name, {
        roomCode,
        epoch,
        state: name === 'client-update' ? { seq } : Buffer.from([seq]),
      });
    sender.emit('net-ping', { at: 100 });
    assert.deepEqual(await response, { at: 100 }, name);
    assert.equal(game.party.throttled.get(name), budget * 3);
  }
  assert.deepEqual([...game.party.drops], []);
  assert.equal(room.hostId, owner.seatId);
  assert.equal(room.players.get(seat.seatId).socket.id, client.id);
  assert.equal(room.epoch, epoch);
  assert.deepEqual(room.checkpoint, Buffer.from([2 * RATE_LIMITS['host-checkpoint'] - 1]));
  // A fresh state can pass after the next tick. A reliable reward does not
  // have to wait for the snapshot allowance to replenish.
  const reward = next<{ data: { n: number } }>(client, 'game-event');
  host.emit('direct-event', {
    roomCode,
    epoch,
    targetId: seat.seatId,
    eventType: 'credits',
    data: { n: 24 },
  });
  assert.equal((await reward).data.n, 24);
  now += 34;
  const input = next<{ state: { seq: number } }>(
    host,
    'client-state-update',
    (p) => p.state.seq === 500,
  );
  const update = next<{ state: Buffer }>(client, 'host-state-update', (p) => p.state.length > 1);
  client.emit('client-update', { roomCode, epoch, state: { seq: 500 } });
  host.emit('host-update', { roomCode, epoch, state: Buffer.from('fresh'), checkpoint: true });
  assert.equal((await input).state.seq, 500);
  assert.deepEqual((await update).state, Buffer.from('fresh'));
  assert.deepEqual(room.checkpoint, Buffer.from('fresh'));
});

test('sustained double-rate traffic still exhausts the burst allowance and disconnects', async (t) => {
  const { roomCode, join, start, game } = await rig(t);
  const { client, seat } = await join();
  const { epoch } = await start();
  let now = performance.now();
  t.mock.method(performance, 'now', () => now);
  const rate = RATE_LIMITS['client-update'];
  const burst = () => {
    for (let seq = 0; seq < rate * 2; seq++)
      client.emit('client-update', { roomCode, epoch, state: { seq } });
  };
  for (let second = 0; second < 7; second++) {
    const barrier = next(client, 'net-pong');
    burst();
    client.emit('net-ping', { at: second });
    await barrier;
    now += 1000;
  }
  const closed = next(client, 'disconnect');
  burst();
  assert.equal(await closed, 'io server disconnect');
  assert.equal(game.party.drops.get('client-update/rate'), 8);
  assert.equal(game.party.rooms.get(roomCode).players.has(seat.seatId), false);
});

test('malformed frames still count as violations even inside the forwarding allowance', async (t) => {
  const { roomCode, join, start, game } = await rig(t);
  const { client } = await join();
  const { epoch } = await start();
  const closed = next(client, 'disconnect');
  for (let i = 0; i < 8; i++) client.emit('client-update', { roomCode, epoch, state: null });
  assert.equal(await closed, 'io server disconnect');
  assert.equal(game.party.drops.get('client-update/payload'), 8);
  assert.deepEqual([...game.party.throttled], []);
});

test('guest resumes same seat after transport failure, impostor rejected, kit checkpoint recovered', async (t) => {
  const { host, owner, roomCode, join, start, connect } = await rig(t);
  const { client, seat } = await join();
  await start();
  const frame = Buffer.from('checkpoint');
  host.emit('host-checkpoint', { roomCode, state: frame });
  const away = next<Lobby>(host, 'lobby-state', (l) => l.players.some((p) => !p.online));
  client.io.engine.close();
  assert.equal((await away).players.length, 2);
  const c = await connect();
  const denied = next(c, 'join-error');
  c.emit('resume-room', { ...seat, token: owner.token });
  await denied;
  const recovered = next<{ seatId: string; checkpoint: Buffer; lobby: Lobby }>(c, 'seat-resumed');
  c.emit('resume-room', seat);
  const result = await recovered;
  assert.equal(result.seatId, seat.seatId);
  assert.equal(result.lobby.players.find((p) => p.connectionId === seat.seatId)?.slot, 1);
  assert.notEqual(c.id, result.seatId);
  assert.equal(
    result.lobby.players.every((p) => p.online),
    true,
  );
  assert.deepEqual(result.checkpoint, frame);
  const input = next<{ playerId: string }>(host, 'client-state-update');
  c.emit('client-update', { roomCode, state: { seq: 10 } });
  assert.equal((await input).playerId, seat.seatId);
});

test('host failover advances epoch and the previous host can return as a guest', async (t) => {
  const { host, owner, roomCode, join, start, connect } = await rig(t);
  const { client, seat } = await join();
  const before = await start();
  const changed = next<Lobby>(client, 'host-changed');
  host.io.engine.close();
  const after = await changed;
  assert.equal(after.epoch, before.epoch + 1);
  assert.equal(after.players.find((p) => p.isHost)?.connectionId, seat.seatId);
  assert.equal(after.players.find((p) => p.isHost)?.slot, 1);
  const back = await connect();
  const resumed = next(back, 'seat-resumed');
  back.emit('resume-room', owner);
  await resumed;
  const event = next<{ eventType: string }>(back, 'game-event');
  client.emit('sync-game-event', { roomCode, epoch: before.epoch, eventType: 'game-over' });
  client.emit('sync-game-event', { roomCode, epoch: after.epoch, eventType: 'victory' });
  assert.equal((await event).eventType, 'victory');
  const returned = next<Lobby>(back, 'party-returned');
  client.emit('return-lobby', { roomCode });
  const lobby = await returned;
  assert.deepEqual(
    lobby.players.map((p) => p.slot),
    [0, 1],
  );
  assert.equal(lobby.started, false);
  assert.equal(lobby.players.filter((p) => p.ready).length, 1);
  assert.equal(lobby.players.length, 2);
});

test('legacy lobbies stay isolated and close when their host leaves', async (t) => {
  const { connect } = await rig(t);
  const first = await connect();
  const second = await connect();
  const created = next<Seat>(first, 'room-created');
  first.emit('host-create-room', {});
  const room = await created;
  assert.equal(room.token, undefined);
  const joined = next(second, 'joined-room');
  second.emit('client-join-room', { roomCode: room.roomCode });
  await joined;
  const left = next(second, 'host-disconnected');
  first.disconnect();
  await left;
});

test('polling clients receive binary state, a roster update and explicit leave', async (t) => {
  const { host, roomCode, join, start } = await rig(t);
  const { client } = await join('Phone', 'polling');
  await start();
  const packet = next<{ state: Buffer }>(client, 'host-state-update');
  host.emit('host-update', { roomCode, state: Buffer.from('polling') });
  assert.equal(Buffer.from((await packet).state).toString(), 'polling');
  const left = next<Lobby>(host, 'lobby-state', (l) => l.players.length === 1);
  client.emit('leave-room', { roomCode });
  await left;
});

test('polling saves an attachment on each negotiated hop and preserves mixed peer formats', async (t) => {
  const { game, roomCode, owner, host, start, join, connect } = await rig(
    t,
    { failoverMs: 5000 },
    true,
  );
  const modern = await join('Mobile', 'polling', true);
  const older = await join('Tablet', 'polling');
  const upgraded = await join('Desktop', 'websocket', true);
  assert.equal(owner.pollFrame, 1);
  assert.equal(modern.seat.pollFrame, 1);
  assert.equal(older.seat.pollFrame, undefined);
  const { epoch } = await start();
  const room = game.party.rooms.get(roomCode);
  const large = Buffer.alloc(MAX_SNAPSHOT_BYTES, 0xfe);
  const state = large.toString('base64');
  const arrivals = [modern, older, upgraded].map(({ client }) =>
    next<{ state: Buffer | string }>(client, 'host-state-update'),
  );
  host.emit('host-update', { roomCode, epoch, state, checkpoint: true });
  const [a, b, c] = await Promise.all(arrivals);
  assert.equal(a.state, state);
  assert.deepEqual(b.state, large);
  assert.deepEqual(c.state, large);
  assert.deepEqual(room.checkpoint, large);

  const nextFrame = Buffer.from('checkpoint in binary storage');
  const barrier = next(host, 'net-pong');
  host.emit('host-checkpoint', { roomCode, epoch, state: nextFrame.toString('base64') });
  host.emit('net-ping', { at: 1 });
  await barrier;
  assert.deepEqual(room.checkpoint, nextFrame);
  const replacement = await connect('polling', true);
  const resumed = next<{ checkpoint: string; pollFrame: number }>(replacement, 'seat-resumed');
  replacement.emit('resume-room', { ...modern.seat, cold: true });
  const receipt = await resumed;
  assert.equal(receipt.pollFrame, 1);
  assert.equal(receipt.checkpoint, nextFrame.toString('base64'));
  assert.deepEqual([...game.party.drops], []);
});

test('a WebSocket host sends binary to an opted-in polling peer without exposing the extension to others', async (t) => {
  const { game, roomCode, host, start, join } = await rig(t);
  const { client } = await join('Mobile', 'polling', true);
  const { epoch } = await start();
  const bytes = Buffer.from('binary host');
  const arrived = next<{ state: string }>(client, 'host-state-update');
  host.emit('host-update', { roomCode, epoch, state: bytes });
  assert.equal((await arrived).state, bytes.toString('base64'));
  const barrier = next(host, 'net-pong');
  host.emit('host-update', { roomCode, epoch, state: bytes.toString('base64'), checkpoint: true });
  host.emit('net-ping', { at: 1 });
  await barrier;
  assert.equal(game.party.drops.get('host-update/payload'), 1);
  assert.equal(game.party.rooms.get(roomCode).checkpoint, null);
});

test('malformed or oversize polling packets never replace a valid checkpoint', async (t) => {
  const { game, roomCode, host, start, join } = await rig(t, { failoverMs: 5000 }, true);
  await join();
  const { epoch } = await start();
  const good = Buffer.from('kept');
  host.emit('host-checkpoint', { roomCode, epoch, state: good.toString('base64') });
  const bad = [
    '',
    'YQ',
    'Y Q=',
    'AB==',
    'AA-_',
    Buffer.alloc(MAX_SNAPSHOT_BYTES + 1).toString('base64'),
  ];
  for (const state of bad) host.emit('host-update', { roomCode, epoch, state, checkpoint: true });
  const barrier = next(host, 'net-pong');
  host.emit('net-ping', { at: 1 });
  await barrier;
  assert.equal(game.party.drops.get('host-update/payload'), bad.length);
  assert.deepEqual(game.party.rooms.get(roomCode).checkpoint, good);
});

test('server rejects invalid scores and keeps a moderated, ordered board', async (t) => {
  const { url } = await rig(t);
  const submit = (data: unknown) =>
    fetch(url + '/leaderboard', { method: 'POST', body: JSON.stringify(data) });
  const sample = {
    name: 'Alpha',
    character: 'cypher',
    time: 90,
    level: 4,
    kills: 20,
    victory: false,
  };
  assert.equal((await submit({})).status, 400);
  assert.equal((await submit({ ...sample, name: 'X'.repeat(2100) })).status, 413);
  assert.equal((await submit(sample)).status, 200);
  assert.equal((await submit({ ...sample, name: '🚀', time: 120 })).status, 200);
  const result = await (await fetch(url + '/leaderboard?limit=1')).json();
  assert.equal(result.total, 2);
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].name, 'ANON');
});

test('a rematch immediately frees disconnected seats and accepts new guests', async (t) => {
  const { host, roomCode, start, join } = await rig(t);
  const a = await join();
  const b = await join('Gamma');
  const run = await start();
  const away = next<Lobby>(host, 'lobby-state', (l) => l.players.some((p) => !p.online));
  b.client.io.engine.close();
  await away;
  const result = next(a.client, 'game-event');
  host.emit('sync-game-event', { roomCode, eventType: 'game-over', epoch: run.epoch });
  await result;
  const back = next<Lobby>(host, 'party-returned');
  host.emit('return-lobby', { roomCode, epoch: run.epoch });
  const lobby = await back;
  assert.equal(lobby.players.length, 2);
  assert.ok(lobby.players.every((p) => p.online && p.ready === p.isHost));
  await join('Replacement');
  const ready = next<Lobby>(host, 'lobby-state', (l) => l.players.every((p) => p.ready));
  a.client.emit('lobby-set', { roomCode, ready: true });
  await ready;
  assert.equal((await start()).players.length, 3);
});

test('the host can free exactly one offline reservation in the lobby, never a returning pilot', async (t) => {
  const { game, host, roomCode, join, connect, start } = await rig(t, { rejoinMs: 5000 });
  const { seat, client } = await join('First');
  const second = await join('Second');
  const room = game.party.rooms.get(roomCode)!;
  const targetId = seat.seatId;
  const disappear = async (pilot: Socket) => {
    const nextRoster = next<Lobby>(host, 'lobby-state', (l) =>
      l.players.some((p) => p.connectionId === targetId && !p.online),
    );
    pilot.io.engine.close();
    const row = (await nextRoster).players.find((p) => p.connectionId === targetId)!;
    assert.ok(row.reservation);
    return row.reservation;
  };
  const release = async (actor: Socket, reservation: number) => {
    const ack = next(actor, 'net-pong');
    actor.emit('release-reservation', { roomCode, targetId, reservation, epoch: room.epoch });
    actor.emit('net-ping', { at: 1 });
    await ack;
  };
  const before = await disappear(client);
  await release(second.client, before);
  assert.equal(game.party.drops.get('release-reservation/role'), 1);
  assert.ok(room.players.has(targetId));
  const fresh = await connect();
  const restored = next<{ lobby: Lobby }>(fresh, 'seat-resumed');
  fresh.emit('resume-room', seat);
  assert.ok((await restored).lobby.players.every((p) => !p.reservation));
  await release(host, before);
  assert.equal(room.players.get(targetId)?.socket.id, fresh.id);
  const current = await disappear(fresh);
  assert.notEqual(current, before);
  await release(host, before);
  assert.ok(room.players.has(targetId), 'Old confirmation claimed a later reservation');
  const open = next<Lobby>(host, 'lobby-state', (l) =>
    l.players.every((p) => p.connectionId !== targetId),
  );
  host.emit('release-reservation', { roomCode, targetId, reservation: current, epoch: room.epoch });
  await open;
  assert.ok(!room.players.has(targetId));
  const old = await connect();
  const denial = next<{ message: string }>(old, 'join-error');
  old.emit('resume-room', seat);
  assert.match((await denial).message, /expired/);
  await join('Replacement');
  assert.deepEqual(
    (await start()).players.map((p) => p.slot),
    [0, 2, 1],
  );
});

test('even the host must preserve reserved seats throughout a running match', async (t) => {
  const { game, host, roomCode, join, start } = await rig(t);
  const { client, seat } = await join();
  const { epoch } = await start();
  const offline = next<Lobby>(host, 'lobby-state', (l) => l.players.some((p) => !p.online));
  client.io.engine.close();
  assert.ok((await offline).players.every((p) => !p.reservation));
  const room = game.party.rooms.get(roomCode)!;
  const targetId = seat.seatId;
  const reservation = room.players.get(targetId)!.reservation;
  const ack = next(host, 'net-pong');
  host.emit('release-reservation', { roomCode, targetId, epoch, reservation });
  host.emit('net-ping', { at: 1 });
  await ack;
  assert.ok(room.players.has(targetId));
});

test('switching apps to share an invite or read the results keeps the connected host', async (t) => {
  const { game, host, owner, roomCode, start, join } = await rig(t, { failoverMs: 80 });
  const { client } = await join();
  const room = game.party.rooms.get(roomCode)!;
  async function switchApps() {
    const epoch = room.epoch;
    const ack = next(host, 'net-pong');
    host.emit('seat-live', { roomCode, epoch, visible: false });
    host.emit('net-ping', { at: 1 });
    await ack;
    await new Promise((done) => setTimeout(done, 240));
    assert.equal(room.hostId, owner.seatId);
    assert.equal(room.epoch, epoch);
    host.emit('seat-live', { roomCode, epoch, visible: true });
  }
  await switchApps();
  const { epoch } = await start();
  const result = next(client, 'game-event');
  host.emit('sync-game-event', { roomCode, eventType: 'victory', epoch });
  await result;
  await switchApps();
  // Losing the actual host connection must still let the group rematch.
  const promoted = next<Lobby>(client, 'host-changed');
  host.io.engine.close();
  const after = await promoted;
  const rematch = next<Lobby>(client, 'party-returned');
  client.emit('return-lobby', { roomCode, epoch: after.epoch });
  assert.equal((await rematch).players.length, 1);
});

test('a background host hands off, is excluded while suspended, and rejoins as a guest', async (t) => {
  const { host, roomCode, start, join } = await rig(t);
  const a = await join();
  const run = await start();
  const swapped = next<Lobby>(a.client, 'host-changed');
  host.emit('seat-live', { roomCode, epoch: run.epoch, visible: false });
  const after = await swapped;
  assert.equal(after.players.find((p) => p.isHost)?.connectionId, a.seat.seatId);
  assert.equal(after.players.find((p) => !p.isHost)?.online, false);
  const back = next<Lobby>(a.client, 'lobby-state', (l) => l.players.every((p) => p.online));
  host.emit('seat-live', { roomCode, epoch: after.epoch, visible: true });
  assert.equal((await back).players.find((p) => p.isHost)?.connectionId, a.seat.seatId);
});

test('an overlapping reload waits for the previous socket and never steals a live seat', async (t) => {
  const { host, join, connect, roomCode } = await rig(t);
  const { client, seat } = await join();
  const reload = await connect();
  const pending = next(reload, 'resume-pending');
  reload.emit('resume-room', { ...seat, cold: true });
  await pending;
  const ack = next<Lobby>(host, 'lobby-state', (l) =>
    l.players.some((p) => p.name === 'Still here'),
  );
  client.emit('lobby-set', { roomCode, name: 'Still here' });
  await ack;
  const offline = next<Lobby>(host, 'lobby-state', (l) => l.players.some((p) => !p.online));
  client.io.engine.close();
  await offline;
  const rejoined = next<{ seatId: string }>(reload, 'seat-resumed');
  reload.emit('resume-room', { ...seat, cold: true });
  assert.equal((await rejoined).seatId, seat.seatId);
});

test('a departing polling page can hand over once without waiting for its poll to time out', async (t) => {
  const { game, join, connect, roomCode, owner, start } = await rig(t, { failoverMs: 5000 });
  const { client, seat } = await join('Wing', 'polling');
  const initial = await start();
  assert.ok(seat.reloadKey);
  assert.ok(!JSON.stringify(initial).includes(seat.reloadKey));
  const pilot = game.party.rooms.get(roomCode).players.get(seat.seatId);
  const duplicate = await connect();
  const denied = next(duplicate, 'join-error');
  duplicate.emit('resume-room', { ...seat, cold: true, token: owner.token });
  await denied;
  for (const attempt of [{ cold: false }, { cold: true, reloadKey: undefined }]) {
    const waiting = next(duplicate, 'resume-pending');
    duplicate.emit('resume-room', { ...seat, ...attempt });
    await waiting;
    assert.equal(pilot.socket.id, client.id);
  }
  const replacement = await connect('polling');
  const resumed = next<Seat & { lobby: Lobby }>(replacement, 'seat-resumed');
  const closed = next(client, 'disconnect');
  replacement.emit('resume-room', { ...seat, cold: true });
  const result = await resumed;
  await closed;
  assert.equal(result.seatId, seat.seatId);
  assert.equal(result.lobby.epoch, initial.epoch);
  assert.ok(result.lobby.players.every((p) => p.online));
  assert.ok(result.reloadKey && result.reloadKey !== seat.reloadKey);
  assert.ok(!JSON.stringify(result.lobby).includes(result.reloadKey));
  const replay = next(duplicate, 'resume-pending');
  duplicate.emit('resume-room', { ...seat, cold: true });
  await replay;
  assert.equal(pilot.socket.id, replacement.id);
});

test('a cold host hands off to a synchronized peer while a warm host keeps authority', async (t) => {
  const { host, join, connect, roomCode, owner, start } = await rig(t, { failoverMs: 3000 });
  const { client, seat } = await join();
  const { epoch } = await start();
  const ack = next(client, 'net-pong');
  client.emit('seat-live', { roomCode, synced: true, visible: true });
  client.emit('net-ping', { at: 10 });
  await ack;
  let current = host;
  for (const cold of [false, true]) {
    const offline = next<Lobby>(client, 'lobby-state', (l) => l.players.some((p) => !p.online));
    current.io.engine.close();
    await offline;
    const other = await connect();
    const resumed = next<{ lobby: Lobby }>(other, 'seat-resumed');
    other.emit('resume-room', { ...owner, cold });
    const { lobby } = await resumed;
    assert.equal(lobby.epoch, epoch + Number(cold));
    assert.equal(
      lobby.players.find((p) => p.isHost)?.connectionId,
      cold ? seat.seatId : owner.seatId,
    );
    assert.ok(lobby.players.every((p) => p.online));
    current = other;
  }
});

test('the scoreboard calculates points from the run and rewards an early boss victory', async (t) => {
  const { url } = await rig(t);
  const entries = [
    { name: 'Scout', time: 90.85, kills: 22, victory: false, score: 9999999 },
    { name: 'Winner', time: 480, kills: 2700, victory: true },
    { name: 'Survivor', time: 600, kills: 3000, victory: false },
  ];
  for (const e of entries) {
    const res = await fetch(url + '/leaderboard', {
      method: 'POST',
      body: JSON.stringify({ ...e, character: 'cypher', level: 5 }),
    });
    assert.equal(res.status, 200);
  }
  const data = await (await fetch(url + '/leaderboard')).json();
  assert.deepEqual(
    data.entries.map((x: { name: string; score: number }) => [x.name, x.score]),
    [
      ['Winner', 9500],
      ['Survivor', 9000],
      ['Scout', 922],
    ],
  );
});

test('a relayed full world is stored once and older perishable frames coalesce on a busy link', async (t) => {
  const { game, host, join, start, roomCode } = await rig(t, { failoverMs: 5000 });
  const { client, seat } = await join();
  const { epoch } = await start();
  const room = game.party.rooms.get(roomCode)!;
  const full = Buffer.from('baseline');
  const received = next<{ state: Buffer }>(client, 'host-state-update');
  host.emit('host-update', { roomCode, epoch, state: full, checkpoint: true });
  assert.deepEqual((await received).state, full);
  assert.deepEqual(room.checkpoint, full);
  const target = room.players.get(seat.seatId)!.socket;
  const sent: Buffer[] = [];
  client.on('host-state-update', ({ state }) => sent.push(state));
  const transport = target.conn.transport;
  // Hold this peer's writer without delaying the other connection.
  if (!transport.writable) await once(transport, 'ready');
  transport.writable = false;
  for (const id of [1, 2, 3])
    host.emit('host-update', { roomCode, epoch, state: Buffer.from([id]) });
  const ack = next(host, 'net-pong');
  host.emit('net-ping', { roomCode, epoch, at: 1 });
  await ack;
  assert.equal(target.data.pending?.size, 1);
  const latest = next(client, 'host-state-update');
  transport.writable = true;
  transport.emit('ready');
  await latest;
  assert.deepEqual(sent, [Buffer.from([3])]);
  assert.deepEqual(room.checkpoint, full);
});

test('deeply nested messages are refused before they can overflow the emitter', async (t) => {
  const nest = (levels: number) => {
    let data: Record<string, unknown> = {};
    for (let i = 0; i < levels; i++) data = { a: data };
    return data;
  };
  const cases = [
    ['rtc-signal', false, (data: unknown) => ({ data })],
    ['client-request', false, (data: unknown) => ({ reqType: 'squad-ping', data })],
    ['direct-event', true, (data: unknown) => ({ eventType: 'credits', data })],
    ['sync-game-event', true, (data: unknown) => ({ eventType: 'squad-ping', data })],
    ['host-update', true, (state: unknown) => ({ state })],
  ] as const;
  for (const [name, fromHost, wrap] of cases) {
    const { game, host, owner, roomCode, join, start } = await rig(t);
    const { client, seat } = await join();
    const { epoch } = await start();
    const sender = fromHost ? host : client;
    const targetId = fromHost ? seat.seatId : owner.seatId;
    const closed = next(sender, 'disconnect');
    // Inside every size limit, but far deeper than any real message.
    for (let i = 0; i < 8; i++)
      sender.emit(name, { roomCode, epoch, targetId, ...wrap(nest(1500)) });
    assert.equal(await closed, 'io server disconnect', name);
    assert.equal(game.party.drops.get(name + '/payload'), 8, name);
  }
});

test('abandoned lobbies cannot fill the service and lock out new parties', async (t) => {
  const { game, connect, owner, roomCode } = await rig(t, { maxRooms: 3, rejoinMs: 60_000 });
  const open = async () => {
    const client = await connect();
    const reply = next<Seat>(client, 'room-created');
    client.emit('host-create-room', { protocol, name: 'Drifter' });
    return { client, seat: await reply };
  };
  const drop = async ({ client, seat }: Awaited<ReturnType<typeof open>>) => {
    client.io.engine.close();
    const held = game.party.rooms.get(seat.roomCode)!.players.get(seat.seatId)!;
    while (held.socket) await new Promise((r) => setTimeout(r, 5));
  };
  const first = await open();
  await drop(first);
  const second = await open();
  await drop(second);
  const third = await open();
  assert.equal(game.party.rooms.has(first.seat.roomCode), false, 'Kept the oldest reservation');
  assert.equal(game.party.rooms.has(second.seat.roomCode), true);
  await open();
  assert.equal(game.party.rooms.size, 3);
  // Three connected hosts really are a full service. None can be displaced.
  const late = await connect();
  const busy = next<{ message: string }>(late, 'join-error');
  late.emit('host-create-room', { protocol, name: 'Late' });
  assert.match((await busy).message, /busy/i);
  assert.ok(game.party.rooms.get(roomCode)!.players.get(owner.seatId)!.socket);
  assert.ok(game.party.rooms.has(third.seat.roomCode));
});

test('rate limits tell players apart behind private proxies and ignore forged headers', () => {
  const from = (remoteAddress: string, forwarded?: string, hops = '') =>
    clientAddress(
      { headers: { 'x-forwarded-for': forwarded }, socket: { remoteAddress } } as never,
      hops,
    );
  assert.equal(from('203.0.113.9'), '203.0.113.9');
  assert.equal(from('203.0.113.9', '198.51.100.1'), '203.0.113.9');
  assert.equal(from('::ffff:10.1.2.3', '198.51.100.1'), '198.51.100.1');
  assert.equal(from('10.1.2.3', '1.1.1.1, 198.51.100.1, 172.16.4.4'), '198.51.100.1');
  assert.equal(from('fd00::1', '2001:db8::7'), '2001:db8::7');
  assert.equal(from('10.1.2.3', 'junk'), '10.1.2.3');
  assert.equal(from('192.168.1.20'), '192.168.1.20');
  assert.equal(from('10.1.2.3', '198.51.100.1', '0'), '10.1.2.3');
  assert.equal(from('10.1.2.3', '198.51.100.1, 203.0.113.5', '2'), '198.51.100.1');
});
