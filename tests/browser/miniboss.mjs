/** Capture the new miniboss from three perspectives. Remove the host after
 * the aim is locked and count real authoritative projectiles on each peer. */
import assert from 'node:assert/strict';
import { withGame, startParty } from './harness.mjs';
import { conditionRtc } from './netConditions.mjs';

function trackSalvo() {
  const scene = world.with('isLocalPlayer').first.transform.parent;
  const seen = new Set();
  const tally = (window.volley = {
    warned: false,
    lanes: 0,
    volleys: 0,
    peak: 0,
    directions: [],
    prev: 0,
    distinct: 0,
    clearedAt: null,
    complete: false,
  });
  function watch() {
    const marker = scene.getObjectByName('miniboss-lanes');
    if (marker?.visible) {
      tally.lanes = Math.max(tally.lanes, marker.count);
      tally.warned = true;
    }
    const bolts = [...world.with('isEnemyProjectile')].filter((b) => b.color === 0xff54b9);
    for (const bolt of bolts) seen.add(bolt.id);
    tally.distinct = seen.size;
    if (bolts.length > 0 && !tally.prev) tally.volleys++;
    if (bolts.length > tally.peak) {
      tally.peak = bolts.length;
      tally.directions = bolts
        .map((b) => Math.atan2(b.velocity.x, b.velocity.z))
        .sort((a, b) => a - b);
    }
    tally.prev = bolts.length;
    // Watch long enough to catch a late packet recreating an expired bolt.
    // Stop before the next legitimate windup, even on a busy test machine.
    if (!bolts.length && tally.peak) tally.clearedAt ??= uiState.gameTime;
    if (tally.clearedAt !== null && uiState.gameTime >= tally.clearedAt + 0.25) {
      tally.complete = true;
      return;
    }
    requestAnimationFrame(watch);
  }
  watch();
}
await withGame(async ({ open, shot }) => {
  const host = await open('Orbit', {
    viewport: { width: 1440, height: 900 },
    quality: 'high',
    initialise: conditionRtc,
  });
  await host.getByRole('button', { name: /play with friends/i }).click();
  await host.getByRole('button', { name: /host a lobby/i }).click();
  const room = await host.locator('.lobby-code').innerText();
  const direct = await open('Wing', { room, initialise: conditionRtc });
  const mobile = await open('Lyra', {
    room,
    relay: true,
    touch: true,
    quality: 'low',
    viewport: { width: 390, height: 844 },
  });
  const peers = [direct, mobile];
  const pages = [host, ...peers];
  await startParty(host, peers);
  await host.waitForFunction(() => uiState.netTransport === 'mixed');
  await Promise.all(pages.map((p) => p.evaluate(trackSalvo)));
  await host.evaluate(() => {
    for (const p of world.with('isPlayer')) {
      p.xpMax = 800000;
      p.invulnTimer = 40;
    }
    const scene = world.with('isLocalPlayer').first.transform.parent;
    const gun = __coop.factories.spawnEnemy(scene, 0, -6, 'overseer', 8, 1);
    gun.abilityTimer = 0.6;
  });
  await Promise.all(pages.map((p) => p.waitForFunction(() => window.volley.warned)));
  const aiming = await Promise.all(
    pages.map((p) =>
      p.evaluate(() => {
        const gun = [...world.with('isEnemy')].find((e) => e.enemyType === 'overseer');
        return {
          x: gun.position.x,
          z: gun.position.z,
          yaw: gun.rotationY,
          count: window.volley.lanes,
        };
      }),
    ),
  );
  for (const g of aiming) {
    assert.equal(g.count, 8);
    assert.ok(Math.abs(g.yaw - aiming[0].yaw) < 0.001);
    assert.ok(Math.hypot(g.x - aiming[0].x, g.z - aiming[0].z) < 0.01, JSON.stringify(aiming));
  }
  await Promise.all([shot(host, 'overseer-deck'), shot(mobile, 'overseer-phone')]);
  assert.ok(await host.evaluate(() => !window.volley.volleys), 'Fired before host transfer');
  await host.close();
  await Promise.all(
    peers.map((p) =>
      p.waitForFunction(() => window.volley.peak === 8, undefined, { timeout: 6000 }),
    ),
  );
  await Promise.all(
    peers.map((p) => p.waitForFunction(() => window.volley.complete, undefined, { timeout: 6000 })),
  );
  const result = await Promise.all(
    peers.map((p) =>
      p.evaluate(() => ({
        ...window.volley,
        host: uiState.isHost,
        invalid: __coop.net.netDebug.invalid,
      })),
    ),
  );
  assert.equal(result.filter((r) => r.host).length, 1);
  for (const r of result) {
    assert.equal(r.volleys, 1, JSON.stringify(r));
    assert.equal(r.distinct, 8, JSON.stringify(r));
    assert.equal(r.prev, 0);
    assert.equal(r.invalid, 0);
    for (const dir of r.directions) {
      const angle = ((dir - aiming[0].yaw) * 4) / Math.PI;
      assert.ok(Math.abs(angle - Math.round(angle)) < 0.002);
    }
  }
  console.log(
    '✓ Eight marked lanes on desktop, direct guest and relay phone. A mid-attack host transfer preserved one eight-shot burst.',
  );
});
