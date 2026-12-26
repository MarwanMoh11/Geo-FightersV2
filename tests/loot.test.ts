import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Scene, Vector3 } from 'three';
import { world } from '../src/core/world.ts';
import {
  bankXP,
  getBufferedXP,
  MAX_ACTIVE_XP,
  resetXPBuffer,
  xpToAdvance,
} from '../src/core/XPManager.ts';

test('a full shard pool still delivers bounded XP to a living party member', async (t) => {
  Object.assign(globalThis, { $state: <T>(value: T) => value });
  t.after(() => {
    Reflect.deleteProperty(globalThis, '$state');
    resetXPBuffer();
    for (const e of [...world.with('position')]) world.remove(e);
  });
  await import('../src/systems/EnemySystem.ts');
  const { getDefaultStats } = await import('../src/core/PlayerStats.ts');
  const { LootSystem } = await import('../src/systems/LootSystem.ts');
  const scene = new Scene();
  const addPilot = (level: number, hp: number) =>
    world.add({
      isPlayer: true,
      health: { current: hp, max: 100 },
      position: new Vector3(),
      xp: 0,
      xpMax: xpToAdvance(level),
      level,
      stats: getDefaultStats({}),
      score: 0,
    });
  const down = addPilot(1, 0);
  const away = addPilot(1, 60);
  away.away = true;
  const leading = addPilot(45, 100),
    trailing = addPilot(44, 100);
  for (let i = 0; i < MAX_ACTIVE_XP; i++)
    world.add({
      isXP: true,
      position: new Vector3(22, 0.3, 0),
      velocity: new Vector3(),
      xpValue: 1,
    });
  bankXP(30_718);
  LootSystem(1 / 60, scene);
  assert.equal(trailing.xp, 500);
  assert.equal(leading.xp, 0);
  assert.equal(getBufferedXP(), 30_218);
  for (let i = 0; i < 62; i++) {
    const before = leading.level! + trailing.level!;
    LootSystem(1 / 60, scene);
    assert.ok(leading.level! + trailing.level! - before <= 1);
  }
  assert.equal(world.count('isXP'), MAX_ACTIVE_XP);
  // A partial installment is delivered when it can finish a level.
  const earned = (p: typeof leading, start: number) => {
    let total = p.xp!;
    for (let l = start; l < p.level!; l++) total += xpToAdvance(l);
    return total;
  };
  assert.equal(getBufferedXP() + earned(leading, 45) + earned(trailing, 44), 30_718);
  assert.equal(getBufferedXP(), 0);
  assert.equal(down.xp, 0);
  assert.equal(away.xp, 0);
  assert.ok(Math.abs(leading.level! - trailing.level!) <= 1);
  leading.health!.current = trailing.health!.current = 0;
  bankXP(700);
  LootSystem(1 / 60, scene);
  assert.equal(getBufferedXP(), 700);
  away.away = false;
  LootSystem(1 / 60, scene);
  assert.equal(away.level, 2);
  assert.equal(getBufferedXP(), 690);
});

test('a small bank can finish the opening level and growth is independent of shard size', async (t) => {
  Object.assign(globalThis, { $state: <T>(v: T) => v });
  t.after(() => {
    Reflect.deleteProperty(globalThis, '$state');
    resetXPBuffer();
    for (const e of [...world.with('position')]) world.remove(e);
  });
  await import('../src/systems/EnemySystem.ts');
  const { getDefaultStats } = await import('../src/core/PlayerStats.ts');
  const { LootSystem, awardXP } = await import('../src/systems/LootSystem.ts');
  const scene = new Scene();
  const pilot = () =>
    world.add({
      isPlayer: true,
      health: { current: 90, max: 90 },
      position: new Vector3(),
      xp: 6,
      xpMax: 10,
      level: 1,
      stats: getDefaultStats({}),
      score: 0,
    });
  const first = pilot();
  bankXP(3);
  LootSystem(1 / 60, scene);
  assert.equal(first.level, 1);
  bankXP(1);
  LootSystem(1 / 60, scene);
  assert.equal(first.level, 2);
  assert.equal(first.xp, 0);
  assert.equal(getBufferedXP(), 0);
  const single = pilot(),
    batch = pilot();
  single.shopRanks = batch.shopRanks = { growth: 1 };
  for (let i = 0; i < 30; i++) awardXP(single, 1);
  awardXP(batch, 30);
  assert.equal(single.level, batch.level);
  assert.equal(single.xp, batch.xp);
  assert.ok(Math.abs(single.xpCarry! - batch.xpCarry!) < 1e-7);
});
