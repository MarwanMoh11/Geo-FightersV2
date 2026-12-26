import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { Scene, Vector3 } from 'three';
import { installOfflineModules } from './balance/headless.ts';
import { world, type Entity } from '../src/core/world.ts';

Object.assign(globalThis, { $state: <T>(v: T) => v });
const hooks = installOfflineModules();
const { uiState } = await import('../src/core/UIState.svelte.ts');
const { EnemySystem } = await import('../src/systems/EnemySystem.ts');
const { prepareCombatFrame } = await import('../src/systems/CombatPlayers.ts');
const { CollisionSystem } = await import('../src/systems/CollisionSystem.ts');
const { OverloadSystem, resetOverloads } = await import('../src/systems/OverloadSystem.ts');
hooks.deregister();
Reflect.deleteProperty(globalThis, '$state');

const scene = new Scene();
function place(x: number, fields: Partial<Entity>) {
  return world.add({
    position: new Vector3(x, 0.5, 0),
    velocity: new Vector3(),
    health: { current: 900, max: 900 },
    ...fields,
  });
}
function nova() {
  return place(0, {
    isPlayer: true,
    isLocalPlayer: true,
    character: 'nova',
    connectionId: 'caster',
    ultimateTime: 7,
  });
}
function enemy(x: number, fields: Partial<Entity> = {}) {
  return place(x, { isEnemy: true, enemyType: 'firewall', moveSpeed: 2, ...fields });
}
function frame(dt: number) {
  prepareCombatFrame(dt);
  EnemySystem(dt, scene);
  CollisionSystem(scene, dt);
  OverloadSystem(dt, scene);
}
beforeEach(() => {
  Object.assign(uiState, {
    gameState: 'PLAYING',
    isMultiplayer: false,
    isHost: false,
    showUpgrade: false,
    showProtocolChoice: false,
    corruption: 0,
  });
});
afterEach(() => {
  resetOverloads();
  for (const e of [...world.with('position')]) world.remove(e);
  scene.clear();
});

for (const hz of [20, 60, 144]) {
  test(`Singularity catches a distant target within pulse reach without dragging it into Nova at ${hz} Hz`, () => {
    const p = nova(),
      e = enemy(13);
    let last = e.position.x;
    for (let i = 0; i < 2 * hz; i++) {
      frame(1 / hz);
      assert.ok(e.position.x <= last + 1e-9, 'no overshoot and rebound');
      assert.ok(e.position.x > 3.5, 'no contact between damage pulses');
      assert.ok(e.velocity.length() <= 26.001);
      last = e.position.x;
    }
    assert.ok(last < 5);
    assert.ok(e.health!.current <= 810, 'at least three pulses landed');
    assert.equal(p.health!.current, 900);
  });
}

test('steering through a captured enemy still causes real contact damage', () => {
  const p = nova();
  const e = enemy(9);
  for (let i = 0; i < 45; i++) frame(1 / 60);
  assert.ok(e.position.x > 3.5 && e.position.x < 5);
  assert.equal(p.health!.current, 900);
  for (let i = 0; i < 40; i++) {
    p.position.x += 5.5 / 60;
    frame(1 / 60);
  }
  assert.ok(p.health!.current < 900);
  assert.ok(e.contactCooldown! > 0);
});

test('only authority attracts live arena mobs and preserves existing outward and tangential motion', () => {
  const p = nova();
  p.invulnTimer = 1;
  uiState.isMultiplayer = true;
  const far = enemy(10);
  const boss = enemy(7, { isBoss: true });
  const ice = enemy(9, { isICE: true });
  const outside = enemy(16.01);
  const atCenter = enemy(0);
  const flank = enemy(3);
  const outward = enemy(-3);
  flank.velocity.set(-5, 0, 3);
  outward.velocity.set(-5, 0, 3);
  prepareCombatFrame();
  CollisionSystem(scene);
  OverloadSystem(1 / 60, scene);
  assert.equal(far.velocity.length(), 0);
  assert.equal(flank.velocity.x, -5);
  assert.equal(p.ultimateTime, 7);
  uiState.isHost = true;
  OverloadSystem(1 / 60, scene);
  assert.equal(far.velocity.x, -26);
  assert.equal(far.position.x, 10);
  for (const untouched of [boss, ice, outside, atCenter])
    assert.equal(untouched.velocity.length(), 0);
  assert.deepEqual(flank.velocity.toArray(), [0, 0, 3]);
  assert.deepEqual(outward.velocity.toArray(), [-5, 0, 3]);
});
