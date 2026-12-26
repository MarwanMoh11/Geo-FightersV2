/** Real graphics context loss, transport interruption, page reload and host
 * migration. No artificial clock: suspension must work if the game loop stops. */
import assert from 'node:assert/strict';
import { withGame, startParty } from './harness.mjs';

async function lose(page) {
  await page.evaluate(() => {
    const ext = __renderer.getContext().getExtension('WEBGL_lose_context');
    if (!ext) throw new Error('WEBGL_lose_context unavailable');
    window.restoreGraphics = () => ext.restoreContext();
    ext.loseContext();
  });
  await page.locator('#game-recovery').waitFor();
}
async function restore(page) {
  await page.evaluate(() => window.restoreGraphics());
  await page.locator('#game-recovery').waitFor({ state: 'detached' });
}
async function cutSocket(page) {
  const before = await page.evaluate(() => {
    const socket = __coop.net.getSocket();
    const before = socket.id;
    socket.io.engine.close();
    return before;
  });
  await page.waitForFunction(
    (old) =>
      __coop.net.getSocket()?.id &&
      __coop.net.getSocket().id !== old &&
      !uiState.networkRecovery &&
      uiState.networkStatus === 'connected',
    before,
  );
}

const httpOnly = process.env.GEO_RECOVERY_HTTP === '1';
async function recovery({ open, shot, game }) {
  const solo = await open('Private', {
    initialise: () => {
      const blocked = () => {
        throw new DOMException('Site data disabled', 'SecurityError');
      };
      Object.defineProperty(window, 'localStorage', { get: blocked });
      Object.defineProperty(window, 'sessionStorage', { get: blocked });
    },
  });
  await solo.locator('.play-cta').click();
  await solo.locator('.onb-skip').click();
  await solo.locator('.proto-card').first().click();
  await solo.waitForFunction(() => uiState.gameTime > 0.5);
  await lose(solo);
  const stop = await solo.evaluate(() => uiState.gameTime);
  await shot(solo, 'recover-graphics');
  await solo.waitForTimeout(400);
  assert.equal(await solo.evaluate(() => uiState.gameTime), stop);
  await restore(solo);
  await solo.waitForFunction((t) => uiState.gameTime > t + 0.3, stop);
  await solo.keyboard.down('KeyW');
  await solo.waitForFunction(() => world.with('isLocalPlayer').first.position.z < -0.75);
  await solo.keyboard.up('KeyW');
  await solo.close();
  console.log('✓ Solo works with storage denied and resumes after real WebGL context loss');

  const host = await open('First');
  await host.getByRole('button', { name: /play with friends/i }).click();
  await host.getByRole('button', { name: /host a lobby/i }).click();
  const room = await host.locator('.lobby-code').innerText();
  const guest = await open('Second', { room, relay: httpOnly });
  await startParty(host, [guest]);
  const both = (fn) => Promise.all([host, guest].map(fn));
  const profile = () => ({ id: uiState.peerId, rule: uiState.activeProtocolId });
  const [leader, pilot] = await both((p) => p.evaluate(profile));
  const online = ({ id, rule }) =>
    !!window.uiState &&
    uiState.gameState === 'PLAYING' &&
    !uiState.networkRecovery &&
    uiState.networkStatus === 'connected' &&
    uiState.peerId === id &&
    uiState.activeProtocolId === rule &&
    !uiState.showProtocolChoice &&
    world.count('isPlayer') === 2 &&
    world.count('isEnemy') > 0;
  async function reloadSeat(page, identity, role) {
    if (httpOnly) {
      const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('geo_party_v2')));
      assert.equal(saved.seatId, identity.id);
      assert.equal('reloadKey' in saved, false, 'A duplicate tab must not inherit a handoff');
    }
    const start = performance.now();
    await page.reload();
    await page.waitForFunction(online, identity);
    const elapsed = Math.round(performance.now() - start);
    console.log(role, 'reload to live arena (ms)', elapsed);
    if (httpOnly) assert.ok(elapsed < 10000, 'Reload waited for a stale polling connection');
  }
  await host.evaluate(() => {
    for (const p of world.with('isPlayer')) {
      p.invulnTimer = 120;
      p.xpMax = 900000;
    }
  });
  await cutSocket(host);
  await guest.waitForFunction(online, pilot);
  assert.ok(await host.evaluate(() => uiState.isHost));
  await guest.waitForFunction(() => __coop.net.netDebug.applied >= 15);
  console.log('✓ Brief host transport loss retains authority, identity and both builds');
  async function enterDoor(z, door) {
    await both((p) =>
      p.evaluate(
        ({ z, id }) => {
          for (const p of world.with('isPlayer')) {
            if (p.connectionId !== id) continue;
            p.position.set(0, 0.5, z);
            p.transform?.position.copy(p.position);
            p.netX = 0;
            p.netZ = z;
            p.netGrace = 8;
            p.velocity.set(0, 0, 0);
          }
        },
        { z, id: pilot.id },
      ),
    );
    await guest.waitForFunction((d) => uiState.breachPrompt?.nodeId === d, door);
    await guest.keyboard.press('KeyE');
    await guest.waitForFunction((d) => uiState.breach?.nodeId === d, door);
    await host.waitForFunction((id) => __coop.net.remotePlayers.get(id).isDiving, pilot.id);
  }
  const released = (id) => {
    const p = __coop.net.remotePlayers.get(id);
    return (
      p &&
      !p.away &&
      !p.isDiving &&
      !p.terminalId &&
      !__coop.breach.netCollectNodeStates().some((n) => n.by === id)
    );
  };
  await enterDoor(-56.8, 'depot_1');
  await cutSocket(guest);
  await host.waitForFunction(released, pilot.id);
  await guest.waitForFunction(online, pilot);
  assert.equal(await guest.evaluate(() => !!uiState.breach || !!uiState.dive), false);
  await enterDoor(56.8, 'depot_2');
  await guest.evaluate(() => __coop.breach.resolveBreach('win'));
  await guest.waitForFunction(() => !!uiState.dive);
  await reloadSeat(guest, pilot, 'Guest');
  await host.waitForFunction(released, pilot.id);
  await guest.keyboard.down('KeyA');
  await host.waitForFunction((id) => __coop.net.remotePlayers.get(id).position.x < -1, pilot.id);
  await guest.keyboard.up('KeyA');
  console.log('✓ Interrupted hack and reload during dive release claims and return control');

  await guest.waitForFunction(() => __coop.net.netDebug.applied >= 50);
  const serverParty = game.party.rooms.get(room);
  assert.ok(serverParty.players.get(pilot.id).synced);
  const clock = await guest.evaluate(() => uiState.gameTime);
  await reloadSeat(host, leader, 'Host');
  await guest.waitForFunction(
    () => uiState.isHost && !uiState.networkRecovery && __coop.net.netDebug.sent > 5,
  );
  await guest.waitForFunction(online, pilot);
  assert.equal(serverParty.hostId, pilot.id);
  assert.ok(await host.evaluate((t) => uiState.gameTime >= t, clock));
  assert.equal(await host.evaluate(() => uiState.isHost), false);
  assert.ok(await host.evaluate(() => __coop.net.netDebug.applied > 0));
  console.log('✓ Reloading the host promotes a live peer without rewinding the clock');

  await lose(guest);
  await host.waitForFunction(
    () => uiState.isHost && uiState.lobby.players.some((p) => p.online === false),
  );
  await shot(host, 'suspended-host-handoff');
  await restore(guest);
  await guest.waitForFunction(online, pilot);
  await host.waitForFunction(() => uiState.lobby.players.every((p) => p.online !== false));
  await guest.waitForFunction(() => !uiState.isHost && uiState.gameTime > 1);
  assert.equal(serverParty.hostId, leader.id);
  await guest.keyboard.down('KeyD');
  const x = await host.evaluate((id) => __coop.net.remotePlayers.get(id).position.x, pilot.id);
  await host.waitForFunction(({ id, x }) => __coop.net.remotePlayers.get(id).position.x > x + 0.8, {
    id: pilot.id,
    x,
  });
  await guest.keyboard.up('KeyD');
  console.log('✓ A frozen renderer hands off simulation and resumes in the same seat');

  // Real disconnect lasting longer than the old 35-second client timeout.
  // Delay the transport retry; leave the game and reservation clocks untouched.
  await host.evaluate(() => {
    for (const p of world.with('isPlayer')) {
      p.invulnTimer = 90;
      p.xpMax = 1e6;
    }
  });
  const before = await guest.evaluate(() => {
    const socket = __coop.net.getSocket();
    const info = { clock: uiState.gameTime, seat: uiState.peerId, socket: socket.id };
    socket.io.reconnectionDelay(39000).reconnectionDelayMax(39000).randomizationFactor(0);
    socket.io.engine.close();
    return info;
  });
  await guest.waitForFunction(
    () => uiState.networkStatus === 'reconnecting' && uiState.rejoinSeconds > 80,
  );
  await host.waitForFunction(() => uiState.lobby.players.some((p) => !p.online));
  await shot(guest, 'seat-reservation');
  await guest.waitForFunction(() => uiState.rejoinSeconds < 56 && uiState.rejoinSeconds > 0, null, {
    timeout: 41000,
  });
  await guest.waitForFunction(online, pilot);
  await guest.waitForFunction((t) => uiState.gameTime > t + 30, before.clock);
  const resumed = await guest.evaluate(() => ({
    socket: __coop.net.getSocket().id,
    id: uiState.peerId,
    rejoin: uiState.rejoinSeconds,
    protocol: uiState.activeProtocolId,
  }));
  assert.notEqual(resumed.socket, before.socket);
  assert.deepEqual([resumed.id, resumed.protocol, resumed.rejoin], [before.seat, pilot.rule, 0]);
  await host.waitForFunction(() => uiState.lobby.players.every((p) => p.online));
  console.log(
    '✓ A 39-second transport outage restored the original seat, loadout and running clock',
  );
  if (httpOnly) {
    assert.deepEqual(
      Object.values(game.io.engine.clients).map((c) => c.transport.name),
      ['polling', 'polling'],
    );
    console.log('✓ Both seats stayed on HTTP polling after transport recovery');
  }
}
await withGame(recovery, { httpOnly });
