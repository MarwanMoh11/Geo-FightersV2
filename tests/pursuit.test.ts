import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { Scene, Vector3 } from 'three';
import { installOfflineModules } from './balance/headless.ts';
import { randomStream } from './balance/pilot.ts';
import {
  ARENAS,
  collideAABB,
  getBlockingObstacles,
  setCurrentLevel,
} from '../src/core/LevelData.ts';
import { world, type Entity } from '../src/core/world.ts';
import { ArenaCollision } from '../src/systems/arenaCollision.ts';
import { pursuitMap } from '../src/systems/pursuit.ts';

const hooks = installOfflineModules();
Object.assign(globalThis, { $state: <T>(v: T) => v });
const { EnemySystem } = await import('../src/systems/EnemySystem.ts');
const { spawnEnemy, EnemyType } = await import('../src/core/factories.ts');
const { getDefaultStats } = await import('../src/core/PlayerStats.ts');
const { uiState } = await import('../src/core/UIState.svelte.ts');
const { prepareCombatFrame } = await import('../src/systems/CombatPlayers.ts');
const { CollisionSystem } = await import('../src/systems/CollisionSystem.ts');
const { EnemyAbilitySystem } = await import('../src/systems/EnemyAbilitySystem.ts');
const { PassiveEffectsSystem } = await import('../src/systems/PassiveEffectsSystem.ts');
const { PhysicsSystem } = await import('../src/systems/PhysicsSystem.ts');
const { FinaleBossSystem, resetFinaleBoss, spawnClientBoss, adoptBoss } =
  await import('../src/systems/FinaleBoss.ts');
const { TimelineSpawnerSystem, resumeTimeline, resetTimelineSpawner, finaleEntrance } =
  await import('../src/systems/TimelineSpawner.ts');
const { getViewExtents } = await import('../src/systems/CameraSystem.ts');
const { resetGameTime } = await import('../src/systems/ChestSystem.ts');
hooks.deregister();
Reflect.deleteProperty(globalThis, '$state');

const scene = new Scene();
const random = Math.random;
const dt = 1 / 60;
beforeEach(() => {
  Math.random = randomStream(7);
  setCurrentLevel(ARENAS.pit);
  Object.assign(uiState, {
    isHost: true,
    isMultiplayer: false,
    corruption: 0,
    endlessMode: false,
    showVictoryChoice: false,
    gameState: 'PLAYING',
  });
});
afterEach(() => {
  resetFinaleBoss(scene);
  resetTimelineSpawner();
  resetGameTime();
  for (const e of [...world.with('position')]) {
    e.transform?.removeFromParent();
    world.remove(e);
  }
  Math.random = random;
});

function pilot(x: number, z: number, options: Partial<Entity> = {}) {
  return world.add({
    isPlayer: true,
    position: new Vector3(x, 0.5, z),
    velocity: new Vector3(),
    health: { current: 60, max: 100 },
    stats: { ...getDefaultStats(), recovery: 2, armor: 0 },
    ...options,
  });
}

function clearOfCover(actor: Entity, radius: number) {
  const push = { x: 0, z: 0 };
  for (const o of getBlockingObstacles()) {
    assert.ok(!collideAABB(actor.position.x, actor.position.z, radius - 1e-6, o, push), o.id);
  }
}

for (const arena of ['pit', 'data_core'] as const) {
  test(arena + ' pursuit reaches a seeded set of legal positions from both sides of cover', () => {
    setCurrentLevel(ARENAS[arena]);
    const walls = new ArenaCollision(getBlockingObstacles(), 3.15);
    const rng = randomStream(43);
    const free = (radius: number) => {
      for (;;) {
        const x = (rng() - 0.5) * (140 - 2 * radius),
          z = (rng() - 0.5) * (140 - 2 * radius);
        const p = { x, z };
        walls.resolve(p, radius);
        if (x === p.x && z === p.z) return p;
      }
    };
    for (const boss of [false, true]) {
      const routes = pursuitMap(boss ? 'boss' : 'enemy');
      const radius = boss ? 1.2 : 0.5;
      for (let k = 0; k < 192; k++) {
        const p = free(boss ? 3.15 : radius),
          goal = free(0.8);
        const budget = 2.25 * Math.hypot(goal.x - p.x, goal.z - p.z) + 40;
        const reach = boss ? 3.95 : 1.6;
        for (let steps = 0; Math.hypot(goal.x - p.x, goal.z - p.z) > reach; steps++) {
          assert.ok(steps * 0.12 <= budget, arena + ' blocked on route ' + k);
          const target = routes.toward(p, goal);
          const dx = target.x - p.x,
            dz = target.z - p.z;
          const rate = Math.min(1, 0.12 / Math.hypot(dx, dz));
          p.x += dx * rate;
          p.z += dz * rate;
          walls.resolve(p, radius);
        }
      }
    }
  });
}

test('a virus reaches a pilot behind the plinth without contact through cover or a wall jump', () => {
  const p = pilot(0, -10);
  const downed = pilot(0.1, -28, { health: { current: 0, max: 100 } });
  const away = pilot(-0.1, -28, { away: true });
  const enemy = spawnEnemy(scene, 0, -30, EnemyType.VIRUS);
  prepareCombatFrame();
  let hit = false;
  for (let i = 0; i < 900; i++) {
    const { x, z } = enemy.position;
    EnemySystem(dt, scene);
    PhysicsSystem(dt);
    assert.ok(Math.hypot(enemy.position.x - x, enemy.position.z - z) < 0.043);
    clearOfCover(enemy, 0.5);
    const previous = p.health!.current;
    CollisionSystem(scene, dt);
    if (p.health!.current < previous) {
      assert.equal(previous - p.health!.current, 4);
      assert.ok(enemy.position.distanceTo(p.position) < 1.7);
      hit = true;
      break;
    }
    PassiveEffectsSystem(dt);
  }
  assert.ok(hit);
  assert.ok(p.health!.current > 72);
  assert.equal(away.health?.current, 60);
  assert.equal(downed.health?.current, 0);
  uiState.isMultiplayer = true;
  uiState.isHost = false;
  const hp = p.health?.current;
  PassiveEffectsSystem(1);
  assert.equal(p.health?.current, hp);
});

test('a shield-bearing elite rounds a Data Core bank and retains shield regeneration', () => {
  setCurrentLevel(ARENAS.data_core);
  const p = pilot(0, 26);
  const enemy = spawnEnemy(scene, 0, 42, EnemyType.WEAVER);
  let arrived = false;
  for (let i = 0; i < 3600; i++) {
    EnemySystem(dt, scene);
    EnemyAbilitySystem(dt, scene);
    PhysicsSystem(dt);
    clearOfCover(enemy, 0.5);
    if (enemy.position.distanceTo(p.position) < 1.8) {
      arrived = true;
      break;
    }
  }
  assert.ok(arrived);
  assert.equal(enemy.shieldHp, 60);
  assert.equal(enemy.health?.current, enemy.health?.max);
});

test('a spitter can reposition around cover while committed lunges and dashes stay straight', () => {
  pilot(0, -10);
  const e = spawnEnemy(scene, 0, -26, EnemyType.SPITTER);
  e.velocity.set(0, 0, 2);
  EnemySystem(dt, scene);
  assert.ok(Math.abs(e.velocity.x) > 1);
  e.lobbing = 0.3;
  e.velocity.set(0, 0, 2);
  const stalker = spawnEnemy(scene, 2, -26, EnemyType.STALKER);
  stalker.dashState = 'dash';
  stalker.velocity.set(0, 0, 6);
  EnemySystem(dt, scene);
  assert.equal(e.velocity.x, 0);
  assert.equal(stalker.velocity.x, 0);
});

test('the boss approaches a wall-hugging pilot without oscillating against a server rack', () => {
  setCurrentLevel(ARENAS.data_core);
  const p = pilot(-0.96, -36.85);
  const boss = spawnClientBoss(scene, 0.48, -0.66, 20000, 20000);
  adoptBoss();
  resetGameTime(480);
  let arrived = false;
  for (let i = 0; i < 4800; i++) {
    const { x, z } = boss.position;
    PhysicsSystem(dt);
    FinaleBossSystem(dt, scene);
    assert.ok(Math.hypot(boss.position.x - x, boss.position.z - z) <= 0.8 * dt + 1e-6);
    clearOfCover(boss, 1.2);
    if (boss.position.distanceTo(p.position) < 3.95) {
      arrived = true;
      break;
    }
  }
  assert.ok(arrived);
});

test('the finale reserves one slot in a saturated ring and caps subsequent summons', () => {
  pilot(0, 0);
  for (let i = 0; i < 2500; i++)
    world.add({ isEnemy: true, position: new Vector3(), velocity: new Vector3() });
  resetGameTime(480);
  resumeTimeline(480 - dt);
  TimelineSpawnerSystem(dt, scene);
  assert.equal(world.count('isEnemy'), 2649);
  FinaleBossSystem(dt, scene);
  assert.equal(world.count('isEnemy'), 2650);
  const boss = world.with('isBoss').first!;
  boss.spawnTimer = 2.5;
  FinaleBossSystem(dt, scene);
  assert.equal(world.count('isEnemy'), 2650);
  let removed = 0;
  for (const e of world.with('isEnemy')) {
    if (e.isBoss) continue;
    world.remove(e);
    if (++removed === 151) break;
  }
  boss.spawnTimer = 2.5;
  FinaleBossSystem(dt, scene);
  assert.equal(world.count('isEnemy'), 2500);
});

test('a cornered pilot can share a hidden boss entrance with a spread-out squad', () => {
  const party = [pilot(0, 0), pilot(0, 0), pilot(0, 0), pilot(0, 0)];
  const { halfX, halfZ } = getViewExtents();
  for (const arena of Object.values(ARENAS)) {
    setCurrentLevel(arena);
    const walls = new ArenaCollision(getBlockingObstacles(), 3.15);
    for (let i = 0; i < 300; i++) {
      for (const p of party) {
        p.position.set((Math.random() - 0.5) * 138, 0.5, (Math.random() - 0.5) * 138);
        walls.resolve(p.position, 0.8);
      }
      const site = finaleEntrance(party[0].position, party, 3.15);
      assert.ok(site);
      const { x, z } = site;
      walls.resolve(site, 3.15);
      assert.deepEqual(site, { x, z });
      for (const p of party) {
        assert.ok(
          Math.abs(p.position.x - x) > halfX + 3.15 || Math.abs(p.position.z - z) > halfZ + 3.15,
        );
      }
    }
  }
});

test('boss and adds enter clear of cover and party sightlines, and credit all connected fighters once', () => {
  setCurrentLevel(ARENAS.data_core);
  const host = pilot(0, 0, { scavengerEarned: true });
  const guest = pilot(20, 12);
  const down = pilot(-30, -14, { health: { current: 0, max: 100 } });
  const away = pilot(32, -12, { away: true });
  resetGameTime(480);
  FinaleBossSystem(dt, scene);
  const boss = world.with('isBoss').first!;
  boss.spawnTimer = 2.5;
  FinaleBossSystem(dt, scene);
  assert.equal(world.count('isEnemy'), 4);
  const { halfX, halfZ } = getViewExtents();
  for (const e of world.with('isEnemy')) {
    const r = e.isBoss ? 3.15 : 0.5;
    clearOfCover(e, r);
    for (const p of [host, guest]) {
      assert.ok(
        Math.abs(p.position.x - e.position.x) > halfX + r ||
          Math.abs(p.position.z - e.position.z) > halfZ + r,
      );
    }
  }
  boss.health!.current = 0;
  FinaleBossSystem(dt, scene);
  FinaleBossSystem(dt, scene);
  assert.equal(host.runCredits, 250);
  assert.equal(host.health?.current, 61);
  assert.equal(guest.runCredits, 200);
  assert.equal(down.runCredits, 200);
  assert.equal(down.health?.current, 0);
  assert.equal(away.runCredits ?? 0, 0);
  assert.equal(world.count('isBoss'), 0);
});
