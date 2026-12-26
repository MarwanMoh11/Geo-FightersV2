import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import type { Entity } from '../src/core/world.ts';
import { ArenaCollision } from '../src/systems/arenaCollision.ts';
import { CombatGrid } from '../src/systems/combatGrid.ts';

function enemy(x: number, z: number, extra: Partial<Entity> = {}): Entity {
  return {
    isEnemy: true,
    position: new Vector3(x, 0.5, z),
    velocity: new Vector3(),
    health: { current: 10, max: 10 },
    ...extra,
  };
}

function close(a: number, b: number) {
  assert.ok(Math.abs(a - b) < 1e-8, `${a} differs from ${b}`);
}

test('piercing order uses the first surface, including boss reach, grazes and endpoint contact', () => {
  const grid = new CombatGrid();
  const overlap = enemy(-0.1, 0);
  const small = enemy(3, 0);
  const boss = enemy(5.1, 0, { isBoss: true });
  const elite = enemy(7, 0, { size: 4 });
  const tangent = enemy(8, 0.9);
  const last = enemy(10.9, 0);
  grid.rebuild([last, small, tangent, elite, overlap, boss, enemy(5, 0.9001), enemy(-2, 0)]);
  assert.deepEqual(grid.sweep(0, 0, 10, 0, 0.3), [overlap, boss, small, elite, tangent, last]);
  [0, 0.165, 0.21, 0.55, 0.8, 1].forEach((t, i) => close(grid.hitTime(i), t));
  assert.deepEqual(grid.sweep(10, 0, 0, 0, 0.3), [last, boss, elite, tangent, small, overlap]);
});

test('orbital overlap is a point test, while near uses just the enemy centers', () => {
  const grid = new CombatGrid();
  const graze = enemy(-0.9, 0);
  const boss = enemy(3.4, 0, { isBoss: true });
  const center = enemy(0, 0);
  grid.rebuild([graze, boss, center, enemy(0, -0.91)]);
  assert.deepEqual(new Set(grid.sweep(0, 0, 0, 0, 0.3)), new Set([center, graze, boss]));
  for (let i = 0; i < 3; i++) assert.equal(grid.hitTime(i), 0);
  assert.deepEqual(grid.near(0, 0, 0), [center]);
  assert.deepEqual(new Set(grid.near(0, 0, 0.9)), new Set([center, graze]));
  assert.deepEqual(grid.sweep(0, 0, 0, 0, 0), [center]);
});

test('chain and blast queries preserve the outer sweep and impact times', () => {
  const grid = new CombatGrid();
  const enemies = [enemy(1, 0), enemy(8, 0), enemy(15, 0)];
  grid.rebuild(enemies);
  const hits = grid.sweep(-1, 0, 18, 0, 0.3);
  const visited: Entity[] = [];
  for (let i = 0; i < hits.length; i++) {
    const e = hits[i];
    visited.push(e);
    const nearby = grid.near(e.position.x, 0, 8);
    assert.equal(nearby.length, i === 1 ? 3 : 2);
    assert.equal(grid.near(0, 0, 12), nearby);
    close(grid.hitTime(i), (e.position.x + 0.1) / 19);
  }
  assert.deepEqual(visited, enemies);
  assert.equal(grid.sweep(0, 0, 0, 0, 0.3), hits);
});

test('the earliest piece of cover clips the sweep without losing a hit before the wall', () => {
  const walls = new ArenaCollision(
    [8, 0].map((x) => ({
      id: String(x),
      type: 'wall' as const,
      x,
      z: 0,
      width: 1,
      depth: 4,
      blocking: true,
    })),
    1.2,
  );
  const end = { x: 14, z: 0 };
  assert.equal(walls.clipShot(-10, 0, end, 0.3), true);
  close(end.x, -0.8);
  const before = enemy(-2, 0);
  const grid = new CombatGrid();
  grid.rebuild([enemy(1.2, 0), enemy(10, 0), before]);
  assert.deepEqual(grid.sweep(-10, 0, end.x, end.z, 0.3), [before]);
});

test('skips ICE, dead and invalid bodies, including deaths during the current frame', () => {
  const grid = new CombatGrid();
  const living = enemy(1, 0);
  const inactive = [
    enemy(2, 0, { isICE: true }),
    enemy(3, 0, { health: undefined }),
    enemy(4, 0, { health: { current: 0, max: 5 } }),
    enemy(Number.NaN, 0),
  ];
  grid.rebuild([living, ...inactive]);
  assert.deepEqual(grid.sweep(0, 0, 8, 0, 0.3), [living]);
  living.health!.current = 0;
  assert.deepEqual(grid.sweep(0, 0, 8, 0, 0.3), []);
  assert.deepEqual(grid.near(0, 0, 10), []);
  living.health!.current = 2;
  living.isICE = true;
  assert.deepEqual(grid.sweep(0, 0, 8, 0, 0.3), []);
  assert.deepEqual(grid.near(0, 0, 10), []);
  grid.rebuild([]);
  assert.deepEqual(grid.sweep(0, 0, 8, 0, 0.3), []);
});

test('large effects and wrapped buckets visit each body exactly once', () => {
  const grid = new CombatGrid();
  const enemies = Array.from({ length: 2000 }, (_, i) => enemy(100 - i * 0.1, 0));
  grid.rebuild(enemies);
  const hits = grid.sweep(-101, 0, 101, 0, 0.3);
  assert.equal(hits.length, enemies.length);
  for (let i = 0; i < hits.length; i++) {
    assert.equal(hits[i], enemies[enemies.length - 1 - i]);
    close(grid.hitTime(i), (hits[i].position.x + 100.1) / 202);
  }
  const first = enemy(-1.5, -2);
  const distant = enemy(254.5, -2);
  grid.rebuild([first, distant, ...enemies]);
  assert.deepEqual(grid.near(-1.5, -2, 0.5), [first]);
  assert.deepEqual(grid.sweep(254, -2, 255, -2, 0.3), [distant]);
  assert.equal(grid.near(0, 0, 1000).length, 2002);
  assert.equal(new Set(grid.sweep(-1000, 0, 1000, 0, 3)).size, 2002);
});

// Independent reference: project onto the unit segment, then subtract the
// half-chord length to find the entry time. No spatial index is involved.
function contact(e: Entity, x: number, z: number, vx: number, vz: number, bullet: number) {
  const radius = bullet + (e.isBoss ? 3.15 : Math.max(0.6, (e.size ?? 1.5) * 0.3));
  const dx = e.position.x - x;
  const dz = e.position.z - z;
  const d2 = dx * dx + dz * dz;
  if (d2 <= radius * radius) return 0;
  const length = Math.hypot(vx, vz);
  if (!length) return Infinity;
  const center = (dx * vx + dz * vz) / length;
  const chordSq = radius * radius - (d2 - center * center);
  if (center < 0 || chordSq < 0) return Infinity;
  const t = (center - Math.sqrt(chordSq)) / length;
  return t <= 1 ? t : Infinity;
}

test('seeded sweeps agree with exhaustive geometry over mixed crowds and extreme paths', () => {
  let seed = 124;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const grid = new CombatGrid();
  const bodies = Array.from({ length: 2000 }, (_, i) =>
    enemy((random() - 0.5) * 110, (random() - 0.5) * 110, {
      isBoss: i === 0,
      size: i % 19 === 0 ? 6 : random() * 3,
    }),
  );
  grid.rebuild(bodies);
  for (let i = 0; i < 180; i++) {
    const x = (random() - 0.5) * 110;
    const z = (random() - 0.5) * 110;
    const span = [0, 1.2, 3, 12, 128, 1500][i % 6];
    const vx = (random() - 0.5) * span;
    const vz = (random() - 0.5) * span;
    const radius = random() * 2;
    const expected = new Map<Entity, number>();
    for (const e of bodies) {
      const t = contact(e, x, z, vx, vz, radius);
      if (t !== Infinity) expected.set(e, t);
    }
    const actual = grid.sweep(x, z, x + vx, z + vz, radius);
    assert.equal(actual.length, expected.size);
    for (let j = 0; j < actual.length; j++) {
      close(grid.hitTime(j), expected.get(actual[j])!);
      if (j) assert.ok(grid.hitTime(j) >= grid.hitTime(j - 1));
      expected.delete(actual[j]);
    }
    assert.equal(expected.size, 0);
  }
});
