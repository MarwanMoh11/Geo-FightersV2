import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { Object3D, PerspectiveCamera, Scene, Vector3 } from 'three';
import { world, type Entity } from '../src/core/world.ts';
import {
  ARENAS,
  collideAABB,
  getBlockingObstacles,
  setCurrentLevel,
} from '../src/core/LevelData.ts';
import {
  livingPlayerCount,
  partyHpMultiplier,
  partySpawnMultiplier,
  refreshPartyDifficulty,
} from '../src/core/difficulty.ts';
import { randomStream } from './balance/pilot.ts';

Object.assign(globalThis, { $state: <T>(value: T) => value });
await import('../src/systems/EnemySystem.ts');
const { uiState } = await import('../src/core/UIState.svelte.ts');
const { getDefaultStats } = await import('../src/core/PlayerStats.ts');
const { spawnEnemy, EnemyType } = await import('../src/core/factories.ts');
const { getWave } = await import('../src/core/SpawnTimeline.ts');
const { TimelineSpawnerSystem, resumeTimeline, resetTimelineSpawner, getSpawnerDebugInfo } =
  await import('../src/systems/TimelineSpawner.ts');
const { CollisionSystem } = await import('../src/systems/CollisionSystem.ts');
const { prepareCombatFrame } = await import('../src/systems/CombatPlayers.ts');
const { CameraSystem, getViewExtents, resetCamera } =
  await import('../src/systems/CameraSystem.ts');
Reflect.deleteProperty(globalThis, '$state');

const scene = new Scene();
const random = Math.random;
function clear() {
  for (const e of [...world.with('position')]) {
    e.transform?.removeFromParent();
    world.remove(e);
  }
  refreshPartyDifficulty();
}
beforeEach(() => {
  Math.random = randomStream(13);
  Object.assign(uiState, { corruption: 0, isMultiplayer: false, endlessMode: false });
  setCurrentLevel(ARENAS.pit);
  resetTimelineSpawner();
});
afterEach(() => {
  Math.random = random;
  clear();
  resetTimelineSpawner();
});

function pilot(x = 0, z = 0, options: Partial<Entity> = {}) {
  return world.add({
    isPlayer: true,
    position: new Vector3(x, 0.5, z),
    velocity: new Vector3(),
    health: { current: 100, max: 100 },
    stats: getDefaultStats(),
    ...options,
  });
}
function existing(count: number) {
  for (let i = 0; i < count; i++) {
    world.add({
      isEnemy: true,
      position: new Vector3(),
      velocity: new Vector3(),
      health: { current: 1, max: 1 },
    });
  }
}
function at(time: number) {
  refreshPartyDifficulty();
  resumeTimeline(time - 1 / 60);
  TimelineSpawnerSystem(1 / 60, scene);
  return [...world.with('isEnemy')].filter((e) => !e.isICE && !!e.enemyType);
}
function close(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-8, actual + ' differs from ' + expected);
}

test('the Overseer appears at seven minutes and again in the Endless rotation', () => {
  pilot();
  const first = at(420).filter((e) => e.enemyType === EnemyType.OVERSEER);
  assert.equal(first.length, 1);
  assert.equal(first[0].abilityKind, 'ranged');
  assert.ok(first[0].health!.max >= 1200);
  world.remove(first[0]);
  uiState.endlessMode = true;
  const next = at(740).filter((e) => e.enemyType === EnemyType.OVERSEER);
  assert.equal(next.length, 1);
  assert.ok(next[0].health!.max > first[0].health!.max);
});

test('minute nine uses separate health, speed and contact curves for elites, rings and quota fills', () => {
  const player = pilot();
  const enemies = at(540);
  assert.equal(enemies.length, 2 + 400 + 120);
  assert.ok(enemies.every((e) => e.wavePower === 4.5));
  const hydras = enemies.filter((e) => e.enemyType === EnemyType.HYDRA);
  assert.equal(hydras.length, 2);
  const elite = hydras[0];
  assert.equal(elite.health?.max, 5000);
  close(elite.moveSpeed!, 0.45 * 1.3);
  const viruses = enemies.filter((e) => e.enemyType === EnemyType.VIRUS);
  assert.equal(viruses.filter((e) => e.health?.max === 15 && e.moveSpeed === 3.75).length, 400);
  assert.ok(viruses.some((e) => e.health?.max === 30 && e.moveSpeed === 3.25));
  // Verify the real contact path. The old damage multiplier made this a 160 HP one-shot.
  elite.position.copy(player.position);
  player.stats!.armor = 0;
  prepareCombatFrame();
  CollisionSystem(scene, 1 / 60);
  assert.equal(player.health?.current, 28);
});

test('each minute uses its authored contact damage independently of party and corruption HP', () => {
  pilot();
  pilot();
  uiState.corruption = 5;
  for (let i = 0; i < 10; i++) {
    const wave = getWave(i * 60);
    const enemies = at(i * 60 + 1);
    assert.equal(enemies.length, 120);
    assert.ok(enemies.every((e) => e.wavePower === wave.dmgMult));
    for (const e of enemies) world.remove(e);
  }
});

test('squad density and pooled HP scale with living seats and ignore disconnected or downed pilots', () => {
  pilot(30, 30, { away: true });
  pilot(-30, -30, { health: { current: 0, max: 100 } });
  assert.equal(livingPlayerCount(), 1);
  for (let n = 1; n <= 4; n++) {
    pilot();
    const enemies = at(1);
    assert.equal(livingPlayerCount(), n);
    assert.equal(enemies.length, 40 + 26 * (n - 1));
    close(partySpawnMultiplier() * partyHpMultiplier(), n);
    for (const e of enemies) world.remove(e);
  }
});

test('each side of a separated party receives its share of the same fill, while dive ICE are separate', () => {
  pilot(-47, 0);
  pilot(47, 0);
  for (let i = 0; i < 12; i++) spawnEnemy(scene, 0, 0, EnemyType.VIRUS, 1, 1, false, 1, true);
  const enemies = at(1);
  assert.equal(world.count('isICE'), 12);
  assert.equal(enemies.length, 66);
  assert.equal(getSpawnerDebugInfo().alive, 66);
  assert.equal(getSpawnerDebugInfo().minAlive, 66);
  assert.equal(enemies.filter((e) => e.position.x < 0).length, 33);
});

test('full waves reserve seats for coincident elites before clipping the formation', () => {
  pilot();
  existing(2499);
  world.add({ isEnemy: true, isBoss: true, position: new Vector3(), velocity: new Vector3() });
  const enemies = at(510);
  assert.equal(getSpawnerDebugInfo().alive, 2650);
  assert.equal(enemies.filter((e) => e.enemyType === EnemyType.ENFORCER).length, 4);
  assert.equal(enemies.filter((e) => e.enemyType === EnemyType.GLITCH).length, 146);
  assert.ok(enemies.every((e) => e.wavePower === 3.5));
  assert.equal(at(540).length, 150);
});

for (const arena of ['pit', 'data_core'] as const) {
  test(arena + ' rings and lines in corners stay clear of walls, teammates and solid props', () => {
    setCurrentLevel(ARENAS[arena]);
    const scratch = { x: 0, z: 0 };
    for (const time of [540, 570]) {
      for (const [x, z] of [
        [69, 69],
        [-69, 69],
        [69, -69],
        [-69, -69],
        [12, 0],
        [0, 4],
      ]) {
        const players = [pilot(x, z), pilot(x > 0 ? x - 34 : x + 34, z)];
        const enemies = at(time);
        assert.equal(enemies.length, time === 540 ? 522 : 420);
        for (const enemy of enemies) {
          const { x, z } = enemy.position;
          assert.ok(Math.max(Math.abs(x), Math.abs(z)) <= 68);
          for (const p of players)
            assert.ok((x - p.position.x) ** 2 + (z - p.position.z) ** 2 >= 100);
          for (const o of getBlockingObstacles())
            assert.ok(!collideAABB(x, z, 0.5, o, scratch), o.id);
        }
        const sites = new Set(
          enemies.map((e) => e.position.x.toFixed(5) + ',' + e.position.z.toFixed(5)),
        );
        assert.equal(sites.size, enemies.length);
        clear();
      }
    }
  });
}

test('quota cadence carries frame fractions across 30, 60 and 120 Hz and increases entering endless', () => {
  for (const start of [541, 602]) {
    const counts = [];
    for (const hz of [30, 60, 120]) {
      pilot();
      existing(950);
      uiState.endlessMode = start > 600;
      resumeTimeline(start);
      for (let i = 0; i < hz * 10; i++) TimelineSpawnerSystem(1 / hz, scene);
      counts.push((getSpawnerDebugInfo().alive - 950) / 5);
      clear();
    }
    assert.deepEqual(counts, [counts[0], counts[0], counts[0]]);
    if (start === 541) assert.equal(counts[0], Math.floor(10 / 0.14) + 1);
    else assert.ok(counts[0] > Math.floor(10 / 0.14) + 1);
  }
});

test('host resumption skips past endless encounters and preserves the next elite rotation and scaling', () => {
  pilot();
  uiState.endlessMode = true;
  existing(950);
  assert.equal(at(700).length, 5);
  const next = at(715).filter((e) => e.enemyType === EnemyType.WEAVER);
  assert.equal(next.length, 1);
  close(next[0].wavePower!, 4.5 * 1.12 ** (115 / 60));
  assert.equal(next[0].health?.max, Math.round(180 * 10 * 1.12 ** (115 / 60)));
  const ring = at(720).filter((e) => e.enemyType === EnemyType.VIRUS && e.moveSpeed === 3.75);
  assert.equal(ring.length, 224);
  assert.equal(ring[0].health?.max, Math.round(3 * 10 * 0.5 * 1.12 ** 2));
  close(ring[0].wavePower!, 4.5 * 1.12 ** 2);
  const before = world.count('isEnemy');
  resumeTimeline(720);
  TimelineSpawnerSystem(1 / 60, scene);
  assert.equal(world.count('isEnemy') - before, 5);
});

test('a high-corruption squad gets the same pressure even when its tick is faster than rendering', () => {
  const totals = [];
  for (const hz of [30, 60, 120]) {
    for (let i = 0; i < 4; i++) pilot();
    uiState.corruption = 10;
    refreshPartyDifficulty();
    existing(2480);
    resumeTimeline(541);
    let spawned = 0;
    for (let i = 0; i < hz / 2; i++) {
      TimelineSpawnerSystem(1 / hz, scene);
      // Clear each new batch so the cap cannot hide a slower refill rate.
      for (const e of world.with('isEnemy', 'enemyType')) {
        spawned++;
        world.remove(e);
      }
    }
    totals.push(spawned);
    clear();
  }
  assert.deepEqual(totals, [90, 90, 90]);
});

test('a disconnected party does not freeze the clock or queue an old ring for its return', () => {
  const p = pilot(0, 0, { away: true });
  resumeTimeline(59.99);
  TimelineSpawnerSystem(0.02, scene);
  close(getSpawnerDebugInfo().gameTime, 60.01);
  assert.equal(getSpawnerDebugInfo().alive, 0);
  p.away = false;
  TimelineSpawnerSystem(0.02, scene);
  const enemies = [...world.with('isEnemy')];
  assert.equal(enemies.length, 80);
  assert.ok(enemies.every((e) => e.moveSpeed !== 3.75));
});

test('diagonal spawns clear the full deck projection in portrait, desktop and wide views', () => {
  for (const aspect of [9 / 16, 16 / 10, 19.5 / 9]) {
    resetCamera();
    pilot(0, 0, { isLocalPlayer: true, transform: new Object3D() });
    CameraSystem(1 / 60, new PerspectiveCamera(35, aspect, 1, 360));
    const { halfX, halfZ } = getViewExtents();
    const enemies = at(540);
    assert.equal(enemies.length, 522);
    for (const e of enemies) {
      const { x, z } = e.position;
      assert.ok(Math.abs(x) > halfX || Math.abs(z) > halfZ);
    }
    clear();
  }
});
