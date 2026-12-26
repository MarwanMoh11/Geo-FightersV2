import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { InstancedMesh, Matrix4, Scene, Vector3 } from 'three';
import { world } from '../src/core/world.ts';
import { publishInstances } from '../src/core/instances.ts';
import { installOfflineModules } from './balance/headless.ts';

Object.assign(globalThis, { $state: <T>(value: T) => value });
installOfflineModules();
const { prewarmEnemyMeshes, RenderSystem } = await import('../src/systems/RenderSystem.ts');
const { EnemyType } = await import('../src/core/factories.ts');

function add(type: (typeof EnemyType)[keyof typeof EnemyType], x: number) {
  return world.add({
    isEnemy: true,
    enemyType: type,
    position: new Vector3(x, 0.5, 2),
    velocity: new Vector3(),
    health: { current: 1, max: 2 },
  });
}

function batch(scene: Scene, name: string) {
  const found = scene.getObjectByName('horde-' + name);
  assert.ok(found instanceof InstancedMesh);
  return found;
}

afterEach(() => {
  for (const e of [...world.with('isEnemy')]) world.remove(e);
});

test('each live draw publishes the current prefix after shrinking, growth or a skipped frame', () => {
  const scene = new Scene();
  prewarmEnemyMeshes(scene);
  const mesh = batch(scene, 'virus');
  for (const n of [45, 2, 2700, 0, 9]) {
    const before = mesh.instanceMatrix.version;
    publishInstances(mesh, n);
    assert.equal(mesh.count, n);
    assert.equal(mesh.visible, n > 0);
    assert.equal(mesh.instanceMatrix.version, before + Number(n > 0));
    if (!n) continue;
    assert.deepEqual(mesh.instanceMatrix.updateRanges, [{ start: 0, count: n * 16 }]);
    assert.deepEqual(mesh.instanceColor?.updateRanges, [{ start: 0, count: n * 3 }]);
  }
});

test('all enemy types share body and glow poses, while colour buffers stay independent', () => {
  const scene = new Scene();
  const types = Object.values(EnemyType);
  for (const [i, t] of types.entries()) add(t, i);
  RenderSystem(1 / 60, scene);
  const pose = new Matrix4();
  for (const [i, t] of types.entries()) {
    const solid = batch(scene, t),
      glow = batch(scene, 'glow-' + t);
    assert.equal(solid.count, 1);
    assert.equal(glow.count, 1);
    assert.equal(solid.instanceMatrix, glow.instanceMatrix);
    assert.notEqual(solid.instanceColor, glow.instanceColor);
    solid.getMatrixAt(0, pose);
    assert.ok(Math.abs(pose.elements[12] - i) < 0.1);
    assert.ok(pose.elements.every(Number.isFinite));
  }
  assert.equal(batch(scene, 'shadows').count, types.length);
  const clean = new Scene();
  prewarmEnemyMeshes(clean);
  assert.equal(scene.getObjectByName('horde-virus'), undefined);
  assert.equal(batch(clean, 'virus').count, 0);
  RenderSystem(1 / 60, clean);
  assert.equal(batch(clean, 'virus').count, 1);
});

test('a vault replaces the firewall only while the objective exists', () => {
  const scene = new Scene();
  const vault = add('firewall', 2);
  vault.isVault = true;
  add('firewall', 5);
  RenderSystem(1 / 60, scene);
  assert.equal(batch(scene, 'firewall').count, 1);
  assert.equal(scene.getObjectByName('data-vault')?.position.x, 2);
  world.remove(vault);
  RenderSystem(1 / 60, scene);
  assert.equal(batch(scene, 'firewall').count, 1);
  assert.equal(scene.getObjectByName('data-vault'), undefined);
});

test('a single-type formation draws the entire 2650 enemies, then restores shadows after thinning', () => {
  const scene = new Scene();
  const enemies = Array.from({ length: 2650 }, (_, i) => add('glitch', i % 28));
  RenderSystem(1 / 60, scene);
  const solid = batch(scene, 'glitch'),
    glow = batch(scene, 'glow-glitch');
  assert.equal(solid.count, 2650);
  assert.equal(glow.count, 2650);
  assert.equal(batch(scene, 'shadows').visible, false);
  for (const e of enemies.slice(1)) world.remove(e);
  RenderSystem(1 / 60, scene);
  assert.equal(batch(scene, 'shadows').count, 1);
  assert.equal(solid.count, 1);
  assert.equal(glow.count, 1);
  assert.equal(solid.instanceMatrix.updateRanges[0].count, 16);
  world.remove(enemies[0]);
  RenderSystem(1 / 60, scene);
  assert.equal(solid.visible, false);
  assert.equal(glow.visible, false);
  assert.equal(batch(scene, 'shadows').visible, false);
});
