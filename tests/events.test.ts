import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fieldSite, nearbySite, openSite } from '../src/systems/eventSites.ts';
import { xpToAdvance } from '../src/core/XPManager.ts';

test('supply and uplink objectives fit the Pit even beside walls, buildings and corners', () => {
  for (let x = -69; x <= 69; x += 6)
    for (let z = -69; z <= 69; z += 6) {
      if (!openSite(x, z, 0.8)) continue;
      for (const radius of [3.2, 4.3]) {
        const spot = nearbySite({ x, z }, radius, x - z);
        assert.ok(openSite(spot.x, spot.z, radius));
        assert.ok(
          Math.hypot(spot.x - x, spot.z - z) <= 22,
          'An objective spawned too far from the squad',
        );
      }
    }
});

test('early upgrades cost fewer shards, later costs increase without an exponential wall', () => {
  assert.equal(xpToAdvance(1), 10);
  assert.ok(xpToAdvance(10) < 110);
  assert.ok(xpToAdvance(30) < 600);
  for (let i = 1; i < 100; i++) assert.ok(xpToAdvance(i + 1) > xpToAdvance(i));
});

import { deployUplink, freshUplink, tickUplink } from '../src/systems/uplink.ts';

test('uplink opens on schedule, rewards once, decays off-site and can expire', () => {
  const state = freshUplink();
  const spot = { x: 0, z: 0 };
  deployUplink(state, 34, spot, 0);
  assert.equal(state.cycle, 0);
  deployUplink(state, 35, spot, 0);
  tickUplink(state, 37, 2, 1);
  assert.equal(state.target?.progress, 0.4);
  tickUplink(state, 38, 1, 0);
  assert.ok((state.target?.progress ?? 1) < 0.4);
  assert.equal(tickUplink(state, 40, 2, 4), 'captured');
  assert.equal(state.secured, 1);
  assert.equal(tickUplink(state, 41, 1, 4), undefined);
  deployUplink(state, 154, spot, 0);
  assert.equal(state.target, undefined);
  deployUplink(state, 155, spot, 0);
  assert.equal(tickUplink(state, 180, 25, 0), 'expired');
  assert.equal(state.secured, 1);
});

test('uplink channel is frame-rate independent and survives host migration mid-hold', () => {
  for (const fps of [30, 60, 144]) {
    let state = freshUplink();
    deployUplink(state, 35, { x: 0, z: 0 }, 1);
    for (let i = 1; i < 5 * fps; i++) {
      if (i === fps * 2) state = structuredClone(state);
      const result = tickUplink(state, 35 + i / fps, 1 / fps, 1);
      assert.equal(result, undefined);
    }
    assert.equal(tickUplink(state, 40, 1 / fps, 1), 'captured');
  }
});

import { markAt, addMark, validMarks, STRIKE_RADIUS, type Strike } from '../src/systems/strikes.ts';
import { LEVEL_DATA_CORE, LEVEL_THE_PIT, setCurrentLevel } from '../src/core/LevelData.ts';

test('fields fit the deck and dangerous squares give all four pilots room to steer', () => {
  try {
    for (const map of [LEVEL_THE_PIT, LEVEL_DATA_CORE]) {
      setCurrentLevel(map);
      for (let x = -68; x <= 68; x += 8)
        for (let z = -68; z <= 68; z += 8) {
          if (!openSite(x, z, 0.8)) continue;
          const squad = [
            [0, 0],
            [8, 0],
            [-8, 0],
            [0, 8],
          ].map(([dx, dz]) => ({ position: { x: x + dx, z: z + dz } }));
          for (const dx of [0, 8, -8]) {
            const field = fieldSite({ x, z }, dx, 0, squad);
            assert.ok(field && openSite(field.x, field.z, Math.hypot(3, 3)));
            for (const { position } of squad) {
              assert.ok(
                Math.max(Math.abs(position.x - field.x), Math.abs(position.z - field.z)) > 6,
              );
            }
          }
        }
    }
  } finally {
    setCurrentLevel(LEVEL_THE_PIT);
  }
});

test('the Data Core keeps the vaults and offers reachable objectives in every corridor', () => {
  setCurrentLevel(LEVEL_DATA_CORE);
  try {
    for (const id of [
      'armory',
      'databank',
      'substation',
      'stashden',
      'vending_1',
      'vending_2',
      'vending_3',
      'vending_4',
    ]) {
      assert.deepEqual(
        LEVEL_DATA_CORE.obstacles.find((o) => o.id === id),
        LEVEL_THE_PIT.obstacles.find((o) => o.id === id),
      );
    }
    assert.ok(openSite(0, 0, 4.3));
    for (let x = -69; x <= 69; x += 5)
      for (let z = -69; z <= 69; z += 5) {
        if (!openSite(x, z, 0.8)) continue;
        for (const r of [3.2, 4.3]) {
          const spot = nearbySite({ x, z }, r, x + z);
          assert.ok(openSite(spot.x, spot.z, r));
          assert.ok(Math.hypot(spot.x - x, spot.z - z) <= 22);
        }
      }
  } finally {
    setCurrentLevel(LEVEL_THE_PIT);
  }
});

test('strike radius, deduplication, fixed position and overlapping kill attribution agree', () => {
  const marks: Strike[] = [];
  const leader = { x: 0, z: 0 };
  addMark(marks, leader, 'first');
  addMark(marks, { x: 3, z: -2 }, 'second');
  leader.x = 4;
  assert.deepEqual(marks, [{ x: 0, z: 0, owner: 'first' }]);
  assert.equal(markAt(marks, { x: STRIKE_RADIUS, z: 0 })?.owner, 'first');
  assert.equal(markAt(marks, { x: STRIKE_RADIUS + 0.001, z: 0 }), undefined);
  addMark(marks, { x: 0, z: 8 }, 'third');
  assert.equal(markAt(marks, { x: 0, z: 4 })?.owner, 'first');
  assert.equal(markAt(marks, { x: 0, z: 4.1 })?.owner, 'third');
  assert.ok(validMarks(marks));
  for (const bad of [[], [{ x: NaN, z: 0 }], [{ x: 0, z: 72 }], Array(5).fill(leader)])
    assert.ok(!validMarks(bad));
});
