import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { Scene, Vector3 } from 'three';
import { world, type Entity } from '../src/core/world.ts';
import { ARENAS, setCurrentLevel } from '../src/core/LevelData.ts';
import { installOfflineModules } from './balance/headless.ts';

const hooks = installOfflineModules();
Object.assign(globalThis, { $state: <T>(v: T) => v });
const { uiState } = await import('../src/core/UIState.svelte.ts');
const { EnemySystem } = await import('../src/systems/EnemySystem.ts');
const { AnomalySystem, resetAnomalySystem } = await import('../src/systems/AnomalySystem.ts');
hooks.deregister();
Reflect.deleteProperty(globalThis, '$state');

const scene = new Scene();
function place(x: number, z: number, fields: Partial<Entity>) {
  return world.add({
    position: new Vector3(x, 0.5, z),
    velocity: new Vector3(),
    ...fields,
  });
}
function chase(x = 0, z = 0, fields: Partial<Entity> = {}) {
  return place(x, z, {
    isEnemy: true,
    enemyType: 'virus',
    moveSpeed: 2,
    health: { current: 100, max: 100 },
    ...fields,
  });
}
function zone(x = 0, z = 0, size = 6) {
  return place(x, z, { isAnomaly: true, anomalyType: 'defrag', size });
}
function frame(dt: number) {
  EnemySystem(dt, scene);
  AnomalySystem(dt, scene);
}
function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 0.00001, `${actual} should be close to ${expected}`);
}
beforeEach(() => {
  setCurrentLevel({ ...ARENAS.pit, obstacles: [] });
  resetAnomalySystem();
  Object.assign(uiState, {
    isMultiplayer: true,
    isHost: true,
    gameState: 'PLAYING',
    relaySlowTimer: 0,
  });
  place(30, 0, { isPlayer: true, isLocalPlayer: true, health: { current: 100, max: 100 } });
});
afterEach(() => {
  for (const e of [...world.with('position')]) world.remove(e);
  setCurrentLevel(ARENAS.pit);
});

for (const hz of [20, 60, 144]) {
  test(`Defrag grants one 30% pursuit bonus to host and guest at ${hz} Hz and releases it on exit`, () => {
    const dt = 1 / hz;
    const a = zone(),
      b = zone();
    for (const host of [true, false]) {
      uiState.isHost = host;
      const enemy = chase();
      for (let i = 0; i < hz; i++) frame(dt);
      near(enemy.velocity.x, 2.6);
      near(enemy.position.x, 2.6 * (1 - 4 / 60));
      assert.equal(enemy.moveSpeed, 2);
      // Cross the edge while retaining momentum. The first step outside
      // must already aim at the base speed with normal steering damping.
      enemy.position.x = 3.01;
      const entering = enemy.velocity.x;
      frame(dt);
      near(enemy.velocity.x, 2 + (entering - 2) * 0.8 ** (60 * dt));
      for (let i = 1; i < hz; i++) frame(dt);
      near(enemy.velocity.x, 2);
      world.remove(enemy);
    }
    world.remove(a);
    world.remove(b);
    const unboosted = chase();
    for (let i = 0; i < hz; i++) frame(dt);
    near(unboosted.position.x, 2 * (1 - 4 / 60));
  });
}

test('Defrag covers square corners, combines with slows and respects the corrected guest pose', () => {
  uiState.isHost = false;
  uiState.relaySlowTimer = 2;
  const field = zone(-4, 6, 8);
  const trial = (z: number) => {
    const e = chase(18, 0, { netX: 0, netZ: z, chill: 0.8 });
    frame(1 / 60);
    const v = e.velocity.length();
    world.remove(e);
    return v;
  };
  const edge = trial(10),
    outside = trial(10.01);
  near(edge, 1.3 * outside);
  world.remove(field);
  near(trial(10), outside);
});

test('Defrag never multiplies scripted attacks, stationary targets or knockback', () => {
  for (const fields of [
    { abilityKind: 'dash', dashState: 'dash' },
    { abilityKind: 'ranged', enemyType: 'spitter', lobbing: 0.7 },
    { abilityKind: 'ranged', enemyType: 'spitter' },
    { isVault: true },
    { isBoss: true },
    { isICE: true },
    { phased: true },
    { stunTimer: 1 },
    { moveSpeed: 0 },
  ] satisfies Partial<Entity>[]) {
    const sample = () => {
      const e = chase(0, 0, fields);
      if (fields.moveSpeed !== 0) e.velocity.set(1, 0, 2);
      for (let i = 0; i < 10; i++) frame(1 / 60);
      world.remove(e);
      return [...e.position.toArray(), ...e.velocity.toArray()];
    };
    const control = sample();
    const field = zone();
    assert.deepEqual(sample(), control, JSON.stringify(fields));
    world.remove(field);
  }
});

test('a full horde uses current square bounds without stacking overlapping fields', () => {
  zone();
  zone();
  place(20, 20, { isAnomaly: true, anomalyType: 'overclock', size: 14 });
  const enemies: Entity[] = [];
  for (let x = -25; x < 25; x++) for (let z = -25; z < 25; z++) enemies.push(chase(x, z));
  frame(1 / 60);
  let boosted = 0;
  for (const e of enemies) if (e.velocity.length() > 0.5) boosted++;
  assert.equal(boosted, 49);
});
