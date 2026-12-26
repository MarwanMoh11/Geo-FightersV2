/** Place the three normal anomaly types side by side. Walk the guest between
 * them with real control input, then promote it while the vault is active. */
import assert from 'node:assert/strict';
import { withGame, startParty } from './harness.mjs';

await withGame(async ({ open, shot }) => {
  const host = await open('Orbit', {
    quality: 'high',
    viewport: { width: 1440, height: 900 },
    initialise: () => {
      localStorage.setItem('geo_unlocked_achievements', '["ach_win_arena"]');
      localStorage.setItem('geo_arena', 'data_core');
    },
  });
  await host.getByRole('button', { name: /play with friends/i }).click();
  await host.getByRole('button', { name: /host a lobby/i }).click();
  const room = await host.locator('.lobby-code').innerText();
  const guest = await open('Lyra', {
    room,
    touch: true,
    relay: true,
    quality: 'low',
    viewport: { width: 320, height: 640 },
  });
  await startParty(host, [guest]);
  assert.equal(await guest.evaluate(() => uiState.arenaId), 'data_core');
  const id = await guest.evaluate(() => uiState.peerId);
  const both = (fn) => Promise.all([host, guest].map(fn));
  await host.evaluate(() => {
    const scene = world.with('isLocalPlayer').first.transform.parent;
    for (const p of world.with('isPlayer')) {
      p.invulnTimer = 0;
      p.xpMax = 20000;
    }
    const a = __coop.anomaly;
    a.restoreAnomalyTimers({ vaultTimer: 0.05, spawnTimer: 40, vaultExpiry: 0 });
    for (const [i, t] of ['overclock', 'leak', 'defrag'].entries())
      a.createAnomalyZone(scene, t, (i - 1) * 7, -5.5);
  });
  await host.waitForFunction(() => __coop.anomaly.vaultPoi());
  await host.evaluate(() => {
    const v = Array.from(world.with('isEnemy')).find((e) => e.isVault);
    v.health.max = v.health.current = 12000;
    v.position.set(0, 0.5, 10);
  });
  await both((p) =>
    p.waitForFunction(
      () =>
        world.count('isAnomaly') === 3 &&
        world.with('isLocalPlayer').first.transform.parent.getObjectByName('data-vault')?.visible &&
        uiState.waypoint?.label.startsWith('Vault') &&
        uiState.waypoint.z === 10,
      undefined,
      { timeout: 2500 },
    ),
  );
  const fields = await both((p) =>
    p.evaluate(() =>
      Array.from(world.with('isAnomaly'), (z) => [
        z.anomalyType,
        z.size,
        z.position.x,
        z.position.z,
        z.transform.geometry.getAttribute('color').itemSize,
      ]).sort(),
    ),
  );
  assert.deepEqual(fields[0], fields[1]);
  assert.ok(fields[0].every(([, size, , , channels]) => size === 6 && channels === 4));
  await shot(host, 'field-deck');
  await shot(guest, 'field-phone');
  async function fly(key, test) {
    await guest.keyboard.down(key);
    try {
      await guest.waitForFunction(test, undefined, { timeout: 3500 });
    } finally {
      await guest.keyboard.up(key);
    }
  }
  await fly('KeyW', () => world.with('isLocalPlayer').first.position.z < -5);
  await guest.getByRole('alert').filter({ hasText: /Leak/ }).waitFor();
  await guest.waitForFunction(() => uiState.health.current < uiState.health.max - 5);
  await shot(guest, 'field-leak');
  await fly('KeyD', () => world.with('isLocalPlayer').first.position.x > 5.4);
  await guest.getByText(/Defrag ·/).waitFor();
  // Crossing the remaining width of the leak drains more health in transit.
  const hp = await guest.evaluate(() => uiState.health.current);
  await guest.waitForFunction((before) => uiState.health.current > before + 0.3, hp, {
    timeout: 2800,
  });
  await shot(guest, 'field-defrag');
  await fly('KeyA', () => world.with('isLocalPlayer').first.position.x < -5.3);
  await guest.getByText(/Overclock · 2×/).waitFor();
  await host.waitForFunction((id) => __coop.net.remotePlayers.get(id).inOverclock, id);
  await shot(guest, 'field-overclock');
  await guest.evaluate(() => {
    world.with('isLocalPlayer').first.isInvulnerable = true;
  });
  assert.deepEqual(
    await both((p) => p.evaluate(() => [__coop.anomaly.vaultPoi().x, __coop.anomaly.vaultPoi().z])),
    [
      [0, 10],
      [0, 10],
    ],
  );
  const clock = await guest.evaluate(() => __coop.anomaly.vaultPoi().label);
  console.log('✓ Three marked zones, guest damage, healing and doubled fire rate on the host');
  await host.close();
  await guest.waitForFunction(
    () =>
      uiState.isHost && __coop.anomaly.vaultPoi() && world.with('isLocalPlayer').first.inOverclock,
  );
  const resumed = await guest.evaluate(() => ({
    time: __coop.anomaly.vaultPoi().label,
    zones: world.count('isAnomaly'),
    leaked: uiState.insideLeakZone,
    width: document.documentElement.scrollWidth,
  }));
  assert.equal(resumed.zones, 3);
  assert.equal(resumed.leaked, false);
  assert.ok(resumed.width <= 320);
  const seconds = (label) => Number(label.match(/\d+/)[0]);
  assert.ok(seconds(resumed.time) > 0 && seconds(resumed.time) <= seconds(clock));
  await guest.waitForFunction(
    () =>
      !__coop.anomaly.vaultPoi() &&
      !world.with('isLocalPlayer').first.transform.parent.getObjectByName('data-vault') &&
      !uiState.waypoint?.label.startsWith('Vault') &&
      world.count('isAnomaly') === 0,
    undefined,
    { timeout: 23500 },
  );
  assert.equal(await guest.evaluate(() => uiState.insideOverclockZone), false);
  console.log(
    '✓ The active vault kept its countdown across transfer. All zone effects and guidance expired.',
  );
});
