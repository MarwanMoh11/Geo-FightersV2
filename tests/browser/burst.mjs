/** Hold live traffic just before the room handler, as if the TCP reader
 * stalled. The game, heartbeats, physics and reservation clocks keep ticking. */
import assert from 'node:assert/strict';
import { RATE_LIMITS } from '../../shared/protocol.js';
import { withGame, startParty } from './harness.mjs';

function releaseTogether(socket, name, count) {
  return new Promise((resolve, reject) => {
    const pending = [];
    let done = false;
    const timeout = setTimeout(() => {
      done = true;
      reject(new Error('Only received ' + pending.length + ' packets of ' + name));
    }, 25000);
    socket.use(([event], next) => {
      if (done || event !== name) return next();
      pending.push(next);
      if (pending.length !== count) return;
      done = true;
      clearTimeout(timeout);
      for (const forward of pending) forward();
      pending.length = 0;
      setImmediate(resolve);
    });
  });
}

await withGame(async ({ open, game }) => {
  const config = { relay: true, quality: 'low', viewport: { width: 900, height: 560 } };
  const host = await open('First', config);
  await host.getByRole('button', { name: /play with friends/i }).click();
  await host.getByRole('button', { name: /host a lobby/i }).click();
  const room = await host.locator('.lobby-code').innerText();
  const guest = await open('Second', { ...config, room });
  await startParty(host, [guest]);
  await host.evaluate(() => {
    for (const p of world.with('isPlayer')) {
      p.invulnTimer = 120;
      p.xpMax = 1_000_000;
    }
  });
  const readSeat = () => ({
    id: uiState.peerId,
    socket: __coop.net.getSocket().id,
    host: uiState.isHost,
    route: uiState.netTransport,
  });
  const party = game.party.rooms.get(room);
  const epoch = party.epoch;
  const pilots = [guest, host];
  const seats = await Promise.all(pilots.map((p) => p.evaluate(readSeat)));
  assert.ok(seats.every((p) => p.route === 'relay'));
  for (const [i, name] of ['client-update', 'host-update'].entries()) {
    const sender = pilots[i];
    const receiver = pilots[1 - i];
    const socket = party.players.get(seats[i].id).socket;
    const count = RATE_LIMITS[name] * 2 + 48;
    await releaseTogether(socket, name, count);
    const dropped = game.party.throttled.get(name);
    assert.ok(dropped >= 8, 'Expected several seconds of delayed traffic to hit the limiter');
    const start = performance.now();
    const x = await sender.evaluate(() => world.with('isLocalPlayer').first.position.x);
    await sender.keyboard.down('KeyD');
    try {
      await receiver.waitForFunction(
        ({ id, x }) => __coop.net.remotePlayers.get(id)?.position.x > x + 0.5,
        { id: seats[i].id, x },
        { timeout: 5000 },
      );
    } finally {
      await sender.keyboard.up('KeyD');
    }
    const elapsed = Math.round(performance.now() - start);
    assert.deepEqual(await Promise.all(pilots.map((p) => p.evaluate(readSeat))), seats);
    assert.equal(party.epoch, epoch);
    assert.equal(party.players.size, 2);
    console.log('✓', name, { count, dropped, motionAfterReleaseMs: elapsed });
  }
  await guest.keyboard.press('KeyG');
  await host.getByLabel('Second marked a position', { exact: true }).waitFor();
  console.log(
    '✓ Fresh movement and squad ping, original sockets, leader and seats after both bursts',
  );
});
