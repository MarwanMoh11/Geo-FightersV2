/** Reuse the exact same page, scene and renderer through consecutive runs.
 * Compare warmed-up WebGL counts after adding effects and leaving mid-wave. */
import { withGame } from './harness.mjs';
import assert from 'node:assert/strict';

function fill() {
  const { factories: f, chest, anomaly, boss } = __coop;
  const p = world.with('isLocalPlayer').first;
  const scene = p.transform.parent;
  const items = ['medkit', 'magnet', 'key', 'bomb'];
  const crates = ['common', 'uncommon', 'rare', 'epic'];
  p.xpMax = 500000;
  p.invulnTimer = 50;
  for (let i = 0; i < 16; i++) {
    const x = ((i % 8) - 3.5) * 2.8,
      z = i < 8 ? -7 : 7;
    chest.spawnChest(scene, x, z, crates[i % 4]);
    world.add({
      isPickup: true,
      pickupType: items[i % 4],
      position: p.position.clone().set(x, 0.9, z * 0.55),
      velocity: p.velocity.clone().set(0, 0, 0),
    });
  }
  for (let i = 0; i < 8; i++) {
    f.spawnEnemy(scene, 11, i - 4, 'warden', 6);
    f.spawnEnemyProjectile(scene, -11, i - 4, 1, 0, 7, 0xff44aa);
  }
  for (const [i, k] of ['leak', 'defrag', 'overclock'].entries())
    anomaly.createAnomalyZone(scene, k, i * 7 - 7, 11);
  boss.triggerShockwave(scene, p.position, true);
}
function read() {
  const scene = world.with('isLocalPlayer').first.transform.parent;
  const { memory, programs } = __renderer.info;
  const nodes = [];
  scene.traverse((o) => {
    nodes.push(o);
  });
  return {
    geometry: memory.geometries,
    textures: memory.textures,
    programs: programs.length,
    nodes: nodes.length,
    entities: Array.from(world.with('position')).length,
    canvases: document.querySelectorAll('canvas').length,
  };
}
await withGame(async ({ open, shot }) => {
  const page = await open('Again', {
    initialise: () => localStorage.setItem('geo_onboarded', '1'),
  });
  const rounds = Number(process.env.GEO_REPEAT_RUNS ?? 8);
  const counts = [];
  for (let i = 0; i < rounds; i++) {
    await page.locator('.play-cta').click();
    await page.locator('.proto-card').first().click();
    await page.waitForFunction(() => uiState.gameTime > 0.25 && world.count('isEnemy') > 0);
    await page.evaluate(fill);
    await page.waitForFunction(() => world.count('isChest') >= 16 && world.count('isPickup') >= 16);
    if (i === 0) await shot(page, 'drops');
    if (i % 2) await page.waitForTimeout(730);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Quit run', exact: true }).click();
    await page.getByRole('button', { name: 'Keep playing', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Quit run', exact: true }).click();
    await page.locator('.play-cta:enabled').waitFor();
    await page.waitForFunction(() => uiState.gameState === 'MENU');
    counts.push(await page.evaluate(read));
  }
  console.table(counts);
  const stable = counts.slice(2);
  for (const row of counts) {
    assert.equal(row.entities, 1);
    assert.equal(row.canvases, 1);
  }
  for (const key of ['geometry', 'textures', 'nodes', 'programs']) {
    const values = stable.map((r) => r[key]);
    assert.ok(
      Math.max(...values) - Math.min(...values) <= 2,
      key + ' grows after restart ' + values,
    );
  }
  console.log('✓ Same-page restarts clean the world and keep warmed renderer counts stable');
});
