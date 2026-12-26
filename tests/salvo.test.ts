import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { InstancedMesh, Matrix4, Scene, Vector3 } from 'three';
import { world } from '../src/core/world.ts';
import { ARENAS, setCurrentLevel } from '../src/core/LevelData.ts';
import { decodeSnapshot, encodeSnapshot, type SnapshotPlayer } from '../src/core/net/snapshot.ts';
import { installOfflineModules } from './balance/headless.ts';

Object.assign(globalThis, { $state: <T>(v: T) => v });
installOfflineModules();
const { EnemySystem } = await import('../src/systems/EnemySystem.ts');
const { EnemyAbilitySystem } = await import('../src/systems/EnemyAbilitySystem.ts');
const { RenderSystem } = await import('../src/systems/RenderSystem.ts');
const { spawnEnemy } = await import('../src/core/factories.ts');
const { salvo } = await import('../src/systems/salvo.ts');
const { captureArena, applyArena, adoptArena } = await import('../src/core/net/arena.ts');

function pilot(x = 0, z = 0) {
  return world.add({
    isPlayer: true,
    position: new Vector3(x, 0.5, z),
    velocity: new Vector3(),
    health: { current: 100, max: 100 },
  });
}

afterEach(() => {
  for (const e of [...world.with('position')]) world.remove(e);
  setCurrentLevel(ARENAS.pit);
});

for (const kind of ['hydra', 'overseer'] as const) {
  test(
    kind + ' holds its warning through knockback, then fires along the marked lanes once',
    () => {
      const scene = new Scene();
      const p = pilot(3, 7);
      const gun = spawnEnemy(scene, 0, 0, kind);
      gun.position.y = 0.5;
      const attack = salvo(kind)!;
      EnemyAbilitySystem(1 / 60, scene);
      assert.ok(gun.winding);
      assert.equal(gun.telegraph, attack.windup);
      const yaw = gun.rotationY;
      p.position.set(6, 0.5, -4);
      gun.velocity.set(-7, 0, 3);
      gun.stunTimer = 0.2;
      for (let i = 0; i < Math.round(attack.windup * 60) - 1; i++) {
        EnemySystem(1 / 60, scene);
        EnemyAbilitySystem(1 / 60, scene);
      }
      assert.equal(world.count('isEnemyProjectile'), 0);
      assert.equal(gun.rotationY, yaw);
      assert.equal(gun.position.x, 0);
      assert.equal(gun.position.z, 0);
      RenderSystem(1 / 60, scene);
      const mesh = scene.getObjectByName('miniboss-lanes');
      assert.ok(mesh instanceof InstancedMesh);
      assert.equal(mesh.count, kind === 'overseer' ? 8 : 3);
      EnemyAbilitySystem(1 / 60, scene);
      const shots = [...world.with('isEnemyProjectile')];
      assert.equal(shots.length, mesh.count);
      for (const [i, bolt] of shots.entries()) {
        const matrix = new Matrix4();
        mesh.getMatrixAt(i, matrix);
        const direction = new Vector3(0, 0, 1).transformDirection(matrix);
        assert.ok(direction.dot(bolt.velocity.clone().normalize()) > 0.99999);
        assert.equal(bolt.damage, attack.damage);
      }
      assert.equal(gun.winding, false);
      RenderSystem(1 / 60, scene);
      assert.equal(scene.getObjectByName('miniboss-lanes'), undefined);
      EnemyAbilitySystem(1 / 60, scene);
      assert.equal(world.count('isEnemyProjectile'), shots.length);
    },
  );
}

test('an Overseer warning ends where a Data Core pillar stops its bolt', () => {
  setCurrentLevel(ARENAS.data_core);
  const scene = new Scene();
  pilot(12, -12);
  const gun = spawnEnemy(scene, 0, -12, 'overseer');
  EnemyAbilitySystem(1 / 60, scene);
  assert.ok(gun.winding);
  RenderSystem(1 / 60, scene);
  const mesh = scene.getObjectByName('miniboss-lanes');
  assert.ok(mesh instanceof InstancedMesh);
  const pose = new Matrix4();
  mesh.getMatrixAt(0, pose);
  const end = new Vector3(0, 0, 1).applyMatrix4(pose);
  assert.ok(end.x > 8 && end.x < 9.5, 'Unclipped lane ' + end.x);
  assert.ok(Math.abs(end.z + 12) < 0.01);
});

test('a captured mid-windup volley survives a new authority with its target angle intact', () => {
  const scene = new Scene();
  const p = pilot(55, 23);
  const gun = spawnEnemy(scene, 0, 0, 'overseer');
  EnemyAbilitySystem(1 / 60, scene);
  assert.equal(!!gun.winding, false);
  p.position.set(8, 0.5, 3);
  EnemyAbilitySystem(1 / 60, scene);
  EnemyAbilitySystem(0.85, scene);
  const player: SnapshotPlayer = {
    c: 'wing',
    n: 'Wing',
    ch: 'cypher',
    p: [8, 3],
    v: [0, 0],
    f: 0,
    h: 100,
    m: 100,
    l: 1,
    s: 0,
    k: 0,
    d: 0,
    r: 0,
    x: 0,
    xm: 25,
    dv: 0,
  };
  const frame = decodeSnapshot(encodeSnapshot(captureArena(5, 1, [player], true)))!;
  const aim = gun.rotationY!;
  world.remove(gun);
  p.position.set(-6, 0.5, -1);
  applyArena(frame, scene, true);
  adoptArena();
  const mirror = world.with('isEnemy').first!;
  assert.ok(mirror.winding);
  assert.ok(Math.abs(mirror.rotationY! - aim) < 0.0001);
  EnemyAbilitySystem(0.245, scene);
  assert.equal(world.count('isEnemyProjectile'), 0);
  EnemyAbilitySystem(0.01, scene);
  assert.equal(world.count('isEnemyProjectile'), 8);
  const first = world.with('isEnemyProjectile').first!;
  assert.ok(Math.abs(Math.atan2(first.velocity.x, first.velocity.z) - aim) < 0.0001);
});
