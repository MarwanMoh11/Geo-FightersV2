import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  RingGeometry,
  Scene,
  Vector3,
} from 'three';
import { world, type Entity } from '../src/core/world.ts';
import { LEVEL_THE_PIT, setCurrentLevel, type Obstacle } from '../src/core/LevelData.ts';
import { ArenaCollision } from '../src/systems/arenaCollision.ts';
import { HordeGrid } from '../src/systems/hordeGrid.ts';
import { LifecycleSystem } from '../src/systems/LifecycleSystem.ts';
import { ParticleSystem } from '../src/systems/ParticleSystem.ts';
import { PhysicsSystem } from '../src/systems/PhysicsSystem.ts';

function add(options: Partial<Entity>) {
  return world.add({ position: new Vector3(0, 0.5, 0), velocity: new Vector3(), ...options });
}

function clearWorld() {
  for (const e of [...world.with('position')]) {
    world.remove(e);
  }
}

afterEach(() => {
  clearWorld();
  setCurrentLevel(LEVEL_THE_PIT);
});

function near(actual: number, expected: number, tolerance = 1e-8) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);
}

const block: Obstacle = {
  id: 'test',
  type: 'wall',
  x: 0,
  z: 0,
  width: 6,
  depth: 4,
  blocking: true,
};

test('wall contact resolves embedded centers toward the closest face and preserves round corners', () => {
  const walls = new ArenaCollision([block], 1.2);
  for (const sign of [-1, 1]) {
    const xFace = { x: sign * 2.7, z: 0.1 };
    walls.resolve(xFace, 0.8);
    assert.deepEqual(xFace, { x: sign * 3.8, z: 0.1 });
    const zFace = { x: 0, z: sign * 1.6 };
    walls.resolve(zFace, 0.5);
    assert.deepEqual(zFace, { x: 0, z: sign * 2.5 });
    const corner = { x: sign * 3.1, z: 2.1 };
    walls.resolve(corner, 0.8);
    near(Math.hypot(Math.abs(corner.x) - 3, corner.z - 2), 0.8);
  }

  assert.equal(walls.blocksShot(-10, 0, { x: 9, z: 0 }, 0.3), true);
  assert.equal(walls.blocksShot(0, 9, { x: 0, z: -8 }, 0.3), true);
  // Both paths enter the circumscribing square at a corner. Only one hits the disk.
  assert.equal(walls.blocksShot(3, 2.5, { x: 3.5, z: 2 }, 0.3), false);
  assert.equal(walls.blocksShot(3, 2.4, { x: 3.4, z: 2 }, 0.3), true);
  assert.equal(walls.blocksShot(-10, -2.4, { x: 10, z: -2.4 }, 0.3), false);
  assert.equal(walls.blocksShot(0, 0, { x: 0, z: 0 }, 0.3), true);
  const end = { x: 0, z: -1 };
  assert.equal(walls.clipShot(5, 4, end, 0.3), true);
  near(end.x, 3 + 0.3 / Math.SQRT2);
  near(end.z, 2 + 0.3 / Math.SQRT2);
});

test('local motion slides along walls, blocks knockback and rebuilds collision cells on level changes', () => {
  const p = add({ isPlayer: true, isLocalPlayer: true });
  p.position.set(0, 0.5, -14);
  p.velocity.set(4, 1, -450);
  PhysicsSystem(0.05);
  near(p.position.z, -14.2);
  near(p.position.x, 0.2);
  setCurrentLevel({ ...LEVEL_THE_PIT, mapWidth: 20, mapHeight: 40, obstacles: [] });
  p.velocity.set(400, 0, -220);
  PhysicsSystem(0.05);
  near(p.position.x, 9.2);
  near(p.position.z, -19.2);
  p.velocity.set(-400, 0, 800);
  PhysicsSystem(0.05);
  near(p.position.x, -9.2);
  near(p.position.z, 19.2);
});

test('host shots and enemy mirrors advance once, fast shots expire at cover, orbitals stay owner-driven', () => {
  const shot = add({ isProjectile: true, isEnemyProjectile: true, maxLife: 1, lifeTimer: 0 });
  const mirror = add({
    isProjectile: true,
    isEnemyProjectile: true,
    predictionLeft: 0.125,
    maxLife: 1,
    lifeTimer: 0,
  });
  const orbital = add({ isProjectile: true, isOrbital: true, maxLife: 1, lifeTimer: 0 });
  for (const e of [shot, mirror, orbital]) {
    e.position.set(0, 0.5, -12);
    e.velocity.set(0, 0, -300);
  }
  PhysicsSystem(0.05);
  near(shot.position.z, -14.7);
  assert.equal(shot.prevShotX, 0);
  assert.equal(shot.prevShotZ, -12);
  assert.equal(shot.prevShotLife, 0);
  assert.equal(orbital.prevShotZ, undefined);
  near(mirror.position.z, -14.7);
  assert.equal(mirror.predictionLeft, 0);
  near(orbital.position.z, -12);
  assert.equal(shot.lifeTimer, shot.maxLife);
  LifecycleSystem(0.05);
  assert.equal(world.get(shot.id!), undefined);
  assert.equal(world.get(mirror.id!), mirror);
  PhysicsSystem(0.05);
  LifecycleSystem(0.05);
  near(mirror.position.z, -14.7);
  assert.equal(world.get(mirror.id!), mirror);
  assert.equal(world.get(orbital.id!), orbital);
});

test('only motion owners move remote pilots, ICE, XP, and stationary fields', () => {
  for (const flags of [
    { isPlayer: true },
    { isPlayer: true, isLocalPlayer: true, away: true },
    { isEnemy: true, isICE: true },
    { isXP: true },
    { isPool: true },
  ]) {
    add({ ...flags, position: new Vector3(1, 0.07, 4), velocity: new Vector3(8, 3, -5) });
  }
  PhysicsSystem(1 / 30);
  for (const entity of world.with('position')) {
    assert.deepEqual(entity.position.toArray(), [1, 0.07, 4]);
    assert.deepEqual(entity.velocity.toArray(), [8, 3, -5]);
  }
});

test('ballistic debris travels once, rebounds and settles consistently at 30, 60 and 144 Hz', () => {
  function sample(fps: number) {
    const e = add({
      isParticle: true,
      isInstancedParticle: true,
      lifeTimer: 0,
      maxLife: 2,
      spinX: 4,
      spinZ: -10,
      velocity: new Vector3(3, 2, -5),
    });
    const frames: number[] = [];
    for (let frame = 1; frame <= fps; frame++) {
      PhysicsSystem(1 / fps);
      LifecycleSystem(1 / fps);
      ParticleSystem(1 / fps);
      assert.ok(e.position.y >= 0.05);
      if (frame === 1) assert.ok(e.position.y > 0.5, 'initial launch survives physics');
      if (frame % (fps / 6) === 0) frames.push(e.position.y, e.velocity.y, e.rotationX!);
    }
    near(frames[0], 0.5 + 2 / 6 - 12.5 / 36);
    assert.ok(frames[4] > 0, 'vertical velocity reverses after hitting the floor');
    near(e.position.y, 0.05);
    near(e.velocity.y, 0);
    near(e.position.x, 3);
    near(e.position.z, -5);
    near(e.rotationX!, 3);
    near(e.rotationZ!, -7.5);
    world.remove(e);
    return frames;
  }
  const expected = sample(60);
  for (const fps of [30, 144]) sample(fps).forEach((v, i) => near(v, expected[i]));
});

test('shockwave edge matches the damaging radius while static zones and chain arcs retain their shape', () => {
  const wave = new Mesh(new RingGeometry(0.1, 0.2, 32), new MeshBasicMaterial());
  wave.position.y = 0.1;
  const zone = new Mesh();
  zone.position.y = 0.02;
  zone.rotation.x = -Math.PI / 2;
  const arc = new Mesh();
  arc.scale.set(1, 1, 8.5);
  arc.rotation.y = 0.73;
  const particle = { isParticle: true, lifeTimer: 1.25, maxLife: 2.5 };
  const shock = add({ ...particle, transform: wave, ringGrow: 59, isBossShockwave: true });
  const anomaly = add({ ...particle, transform: zone, isAnomaly: true });
  add({ ...particle, transform: arc });
  PhysicsSystem(1 / 60);
  ParticleSystem(1 / 60);
  near(wave.scale.x * wave.geometry.parameters.outerRadius, 6);
  near(wave.material.opacity, 0.4);
  near(shock.position.y, 0.1);
  near(anomaly.position.y, 0.02);
  assert.deepEqual(zone.scale.toArray(), [1, 1, 1]);
  near(zone.rotation.x, -Math.PI / 2);
  assert.deepEqual(arc.scale.toArray(), [1, 1, 8.5]);
  near(arc.rotation.x, 0);
  near(arc.rotation.y, 0.73);
});

test('instanced debris uploads the live range, switches scenes cleanly and hides on expiry', () => {
  const first = new Scene();
  const second = new Scene();
  const e = add({
    isParticle: true,
    isInstancedParticle: true,
    particleColor: 0xffaa55,
    lifeTimer: 0,
    maxLife: 0.2,
    velocity: new Vector3(1, 3, 0),
  });
  ParticleSystem(0.05, first);
  const mesh = first.children[0] as InstancedMesh;
  assert.equal(mesh.count, 1);
  assert.equal(mesh.instanceMatrix.updateRanges[0].count, 16);
  assert.equal(mesh.instanceColor?.updateRanges[0].count, 3);
  const matrix = new Matrix4();
  mesh.getMatrixAt(0, matrix);
  near(matrix.elements[13], e.position.y, 1e-6);
  ParticleSystem(0.05, second);
  assert.equal(first.children.length, 0);
  assert.equal(second.children.length, 1);
  world.remove(e);
  ParticleSystem(0.05, second);
  assert.equal(second.children[0].visible, false);
});

test('horde separation handles duplicate spawns and visits each nearby pair only once', () => {
  const grid = new HordeGrid<{ position: Vector3 }>(0.5);
  const a = { position: new Vector3() };
  const b = { position: new Vector3() };
  for (const x of [-0.08, 0, 0.08]) {
    for (const z of [-0.08, 0, 0.08]) {
      a.position.set(0, 0, 0);
      b.position.set(x, 0, z);
      grid.clear();
      grid.add(a);
      grid.add(b);
      grid.separate(1 / 60);
      const before = Math.hypot(x, z);
      near(a.position.distanceTo(b.position), before + (0.5 - before) * (16 / 60));
      near(a.position.x + b.position.x, x);
      near(a.position.z + b.position.z, z);
    }
  }
  for (let i = 0; i < 2500; i++) grid.add({ position: new Vector3() });
  grid.separate(1 / 30);
  assert.ok(Number.isFinite(a.position.length()));
});

test('target lookup skips dead bodies and still finds targets beyond neighboring cells', () => {
  const body = (x: number, alive: boolean) => ({ position: new Vector3(x, 0, 0), alive });
  const grid = new HordeGrid<ReturnType<typeof body>>(8);
  const at = new Vector3();
  const live = (candidate: ReturnType<typeof body>) => candidate.alive;
  const close = body(0.25, true);
  const far = body(-53, true);
  grid.add(body(-0.01, false));
  grid.add(close);
  grid.add(far);
  assert.equal(grid.nearest(at, live), close);
  close.alive = false;
  assert.equal(grid.nearest(at, live), far);
  grid.clear();
  assert.equal(grid.nearest(at, live), undefined);
});

test('a dense crowd across cell boundaries chooses the same target as an exhaustive search', () => {
  const grid = new HordeGrid<{ position: Vector3 }>(2);
  const targets = Array.from({ length: 400 }, (_, i) => ({
    position: new Vector3(
      Math.cos(i * 1.25) * (4 + (i % 9)),
      0,
      Math.sin(i * 1.25) * (4 + (i % 7)),
    ),
  }));
  for (const target of targets) grid.add(target);
  for (let i = 0; i < 100; i++) {
    const p = new Vector3(Math.cos(i * 1.6) * 8, 0, Math.sin(i * 0.2) * 7);
    const expected = Math.min(...targets.map((e) => p.distanceToSquared(e.position)));
    const result = grid.nearest(p, () => true);
    assert.ok(result);
    near(p.distanceToSquared(result.position), expected);
  }
});

test('the player model follows the constrained pose at every frame rate', () => {
  const model = new Object3D();
  const local = add({ isPlayer: true, isLocalPlayer: true, transform: model });
  for (const fps of [30, 60, 144]) {
    local.position.set(0, 0.5, -14);
    local.velocity.set(2, 4, -10);
    for (let i = 0; i < fps / 2; i++) {
      PhysicsSystem(1 / fps);
      assert.ok(model.position.equals(local.position));
      assert.ok(model.position.z >= -14.2);
    }
    near(local.position.x, 1);
    near(local.position.y, 0.5);
    near(local.position.z, -14.2);
    near(local.velocity.y, 0);
  }
});

test('a promoted boss advances once, stays clear of walls and releases its model on reset', async () => {
  const scene = new Scene();
  fighter(0, { isPlayer: true, isLocalPlayer: true });
  await loadCombat();
  const { spawnClientBoss, adoptBoss, FinaleBossSystem, resetFinaleBoss } =
    await import('../src/systems/FinaleBoss.ts');
  const boss = spawnClientBoss(scene, 5, 0, 80, 100);
  const model = boss.transform!;
  try {
    adoptBoss();
    for (let i = 0; i < 30; i++) {
      FinaleBossSystem(1 / 60, scene);
      PhysicsSystem(1 / 60);
    }
    near(boss.position.x, 4.6);
    near(boss.position.z, 0);
    near(boss.barrageTimer!, 0.5);
    assert.ok(model.position.equals(boss.position));
    boss.position.set(0, 0.5, -14.9);
    PhysicsSystem(1 / 60);
    near(boss.position.z, -13.8);
    near(model.position.z, -13.8);
  } finally {
    resetFinaleBoss(scene);
  }
  assert.equal(model.parent, null);
  assert.equal(world.get(boss.id!), undefined);
});

test('network smoothing alone moves remote pilots across authority changes', async () => {
  const scene = new Scene();
  const model = new Object3D();
  scene.add(model);
  const remote = fighter(0, {
    isPlayer: true,
    transform: model,
    connectionId: 'guest',
    weaponSlots: [{ weaponId: 'pulse_repeater', level: 1 }],
    netSeq: 42,
  });
  await loadCombat();
  const net = await import('../src/core/net/players.ts');
  net.remotePlayers.set('guest', remote);
  try {
    net.setPlayerPosition(remote, 2, 3);
    assert.deepEqual(model.position.toArray(), [2, 0.5, 3]);
    remote.velocity.set(8, 0, -6);
    remote.netX = 4;
    remote.netZ = 3;
    net.updateAuthority(true);
    assert.equal(remote.netSeq, 0);
    assert.equal(world.with('isWeapon').first?.ownerId, remote.id);
    net.HostPlayerSmoothingSystem(1 / 60);
    const hostPose = remote.position.clone();
    assert.ok(hostPose.x > 2 && hostPose.x < 4);
    near(hostPose.z, 3);
    PhysicsSystem(1 / 60);
    assert.ok(remote.position.equals(hostPose));
    assert.ok(model.position.equals(hostPose));

    net.updateAuthority(false);
    remote.netX = 14;
    remote.netZ = 10;
    remote.velocity.set(0, 0, 0);
    net.NetSmoothingSystem(1 / 60);
    PhysicsSystem(1 / 60);
    assert.deepEqual(remote.position.toArray(), [14, 0.5, 10]);
    assert.ok(model.position.equals(remote.position));
  } finally {
    net.dropRemote('guest');
  }
  assert.equal(model.parent, null);
  assert.equal(world.get(remote.id!), undefined);
  assert.equal(world.count('isWeapon'), 0);
});

// Svelte normally compiles the state rune. An identity is enough to run the
// actual enemy and reward systems with the map and ECS in this Node worker.
async function loadCombat(isHost = true) {
  Object.assign(globalThis, { $state: <T>(value: T) => value });
  try {
    const { EnemySystem } = await import('../src/systems/EnemySystem.ts');
    const { prepareCombatFrame } = await import('../src/systems/CombatPlayers.ts');
    const { uiState } = await import('../src/core/UIState.svelte.ts');
    Object.assign(uiState, { isHost, isMultiplayer: true, relaySlowTimer: 0 });
    prepareCombatFrame();
    return EnemySystem;
  } finally {
    Reflect.deleteProperty(globalThis, '$state');
  }
}

function fighter(x: number, extras: Partial<Entity>) {
  return add({ position: new Vector3(x, 0.5, 0), health: { current: 20, max: 20 }, ...extras });
}

test('arena targeting skips away pilots, ICE and phased bodies, and vaults stay fixed', async () => {
  fighter(-1, { isPlayer: true, away: true });
  fighter(8, { isPlayer: true, isLocalPlayer: true });
  const mob = fighter(0, { isEnemy: true });
  const ice = fighter(-0.1, { isEnemy: true, isICE: true });
  const vault = fighter(0.1, { isEnemy: true, isVault: true, moveSpeed: 0 });
  const phased = fighter(0.2, { isEnemy: true, phased: true });
  const boss = fighter(5, { isEnemy: true, isBoss: true, contactCooldown: 1 });
  const tick = await loadCombat();
  tick(1 / 60, new Scene());
  assert.ok(mob.velocity.x > 0);
  near(mob.position.x, mob.velocity.x / 60);
  near(ice.position.x, -0.1);
  near(vault.position.x, 0.1);
  near(phased.position.x, 0.2);
  near(boss.contactCooldown!, 1 - 1 / 60);
});

test('one confusion kill drops loot once and credits only the pilot who triggered it', async () => {
  const host = fighter(4, { isPlayer: true, isLocalPlayer: true, connectionId: 'host' });
  const guest = fighter(5, { isPlayer: true, connectionId: 'guest' });
  fighter(0, { isEnemy: true, confusedTimer: 1, confusedBy: 'guest' });
  fighter(0, { isEnemy: true, confusedTimer: 1, confusedBy: 'guest' });
  const victim = fighter(0.4, { isEnemy: true, health: { current: 0.02, max: 1 } });
  const tick = await loadCombat();
  tick(1 / 60, new Scene());
  assert.equal(world.get(victim.id!), undefined);
  assert.equal(world.count('isXP'), 1);
  assert.equal(guest.kills, 1);
  near(guest.runDamage!, 0.02);
  assert.equal(host.kills ?? 0, 0);
});

test('joiner prediction follows the viewing pilot and preserves host facing, cooldowns and HP', async () => {
  fighter(100, { isPlayer: true });
  fighter(8, { isPlayer: true, isLocalPlayer: true });
  const mob = fighter(0, { isEnemy: true, netX: 0, netZ: 0, rotationY: -1, contactCooldown: 0.4 });
  const far = fighter(100, { isEnemy: true, netX: 80, netZ: 10 });
  fighter(5, { isEnemy: true, confusedTimer: 1 });
  const target = fighter(6, { isEnemy: true });
  const tick = await loadCombat(false);
  tick(1 / 60, new Scene());
  assert.ok(mob.velocity.x > 0);
  near(mob.rotationY!, -1);
  near(mob.contactCooldown!, 0.4);
  near(target.health!.current, 20);
  assert.deepEqual(far.position.toArray(), [80, 0.5, 10]);
});

test('chase and stun travel are stable across 30, 60 and 144 Hz', async () => {
  fighter(100, { isPlayer: true, isLocalPlayer: true });
  const mob = fighter(0, { isEnemy: true, moveSpeed: 3 });
  const tick = await loadCombat();
  const scene = new Scene();
  function simulate(fps: number, stunTimer: number) {
    mob.position.set(0, 0.5, 0);
    mob.velocity.set(-1, 0, 0);
    mob.stunTimer = stunTimer;
    for (let i = 0; i < fps / 2; i++) tick(1 / fps, scene);
    return [mob.position.x, mob.velocity.x];
  }
  for (const stun of [0, 1]) {
    const expected = simulate(60, stun);
    for (const fps of [30, 144])
      simulate(fps, stun).forEach((value, i) => near(value, expected[i]));
  }
});
