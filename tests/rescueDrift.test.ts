import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { Vector3 } from 'three';
import { ARENAS, setCurrentLevel, type ArenaId } from '../src/core/LevelData.ts';
import { world, type Entity } from '../src/core/world.ts';
import { PLAYER_RADIUS, arenaWalls } from '../src/systems/arenaCollision.ts';
import { steerRescue } from '../src/systems/rescueDrift.ts';
import { installOfflineModules, randomStream } from './balance/headless.ts';

Object.assign(globalThis, { $state: <T>(v: T) => v });
const hooks = installOfflineModules();
const { uiState } = await import('../src/core/UIState.svelte.ts');
const { getDefaultStats } = await import('../src/core/PlayerStats.ts');
const { DRIFT_SPEED, PlayerControlSystem } = await import('../src/systems/PlayerControlSystem.ts');
const { PhysicsSystem } = await import('../src/systems/PhysicsSystem.ts');
hooks.deregister();
Reflect.deleteProperty(globalThis, '$state');

afterEach(() => {
  for (const p of [...world.with('isPlayer')]) world.remove(p);
  setCurrentLevel(ARENAS.pit);
});

function player(connectionId: string, x: number, z: number, extra: Partial<Entity> = {}) {
  return world.add({
    isPlayer: true,
    connectionId,
    position: new Vector3(x, 0.5, z),
    velocity: new Vector3(),
    health: { current: 100, max: 100 },
    ...extra,
  });
}

function downed(x: number, z: number) {
  uiState.isMultiplayer = true;
  return player('local', x, z, {
    isLocalPlayer: true,
    input: { x: 0, y: 0, isShooting: false },
    health: { current: 0, max: 100 },
    stats: { ...getDefaultStats(), moveSpeed: 2 },
    knockback: new Vector3(50, 0, 0),
    reviveProgress: 0.25,
  });
}

const paths: [ArenaId, string, number, number, number, number][] = [
  ['data_core', 'pillar face', 12, 7.2, 12, 14.8],
  ['data_core', 'east server rack', 33.2, 0, 40, 0],
  ['data_core', 'opposite banks', 0, -40, 0, 40],
  ['pit', 'plinth', 0, -14.2, 0, -25.8],
  ['pit', 'cargo container', -26, 12, -26, 28],
  ['pit', 'corner vault', -52, -65, -52, -41],
];

for (const [arena, label, x, z, tx, tz] of paths) {
  test(arena + ' rescue rounds the ' + label + ' at ordinary drift speed', () => {
    setCurrentLevel(ARENAS[arena]);
    const pilot = downed(x, z);
    const target = player('rescue', tx, tz);
    const walls = arenaWalls();
    assert.ok(walls.blocksShot(x, z, target.position, PLAYER_RADIUS));
    const input = pilot.input!;
    for (const fps of [20, 60, 144]) {
      pilot.position.set(x, 0.5, z);
      const dt = 1 / fps;
      const limit = (Math.hypot(tx - x, tz - z) + 32) / DRIFT_SPEED;
      let seat = '';
      for (let step = 0; step * dt < limit; step++) {
        const from = pilot.position.clone();
        seat = steerRescue(pilot, seat);
        assert.equal(seat, 'rescue');
        assert.deepEqual(pilot.position, from);
        if (!input.x && !input.y) break;
        assert.ok(Math.abs(Math.hypot(input.x, input.y) - 1) < 1e-10);
        PlayerControlSystem(dt);
        PhysicsSystem(dt);
        assert.ok(Math.abs(pilot.velocity.length() - DRIFT_SPEED) < 1e-10);
        assert.ok(pilot.position.distanceTo(from) <= DRIFT_SPEED * dt + 1e-9);
        assert.ok(!walls.blocksShot(from.x, from.z, pilot.position, PLAYER_RADIUS - 1e-6));
      }
      assert.ok(pilot.position.distanceTo(target.position) <= 2, 'blocked at ' + fps + ' Hz');
      const stop = pilot.position.clone();
      for (let i = 0; i < fps; i++) {
        assert.equal(steerRescue(pilot, seat), 'rescue');
        PlayerControlSystem(dt);
        PhysicsSystem(dt);
        assert.deepEqual(pilot.position, stop);
      }
      assert.equal(pilot.health!.current, 0);
      assert.equal(pilot.reviveProgress, 0.25);
    }
  });
}

test('a small distance change keeps the current rescuer and a much closer pilot takes over', () => {
  const pilot = downed(0, 0);
  const west = player('west', -10, 0);
  const east = player('east', 11, 0);
  assert.equal(steerRescue(pilot), 'west');
  east.position.x = 9;
  assert.equal(steerRescue(pilot, 'west'), 'west');
  assert.equal(pilot.input!.x, -1);
  east.position.x = 5;
  assert.equal(steerRescue(pilot, 'west'), 'east');
  assert.equal(pilot.input!.x, 1);
  east.away = true;
  assert.equal(steerRescue(pilot, 'east'), 'west');
  world.remove(west);
  assert.equal(steerRescue(pilot, 'west'), '');
  assert.deepEqual(pilot.input, { x: 0, y: 0, isShooting: false });
});

test('unavailable seats never divert a rescue and overlapping pilots stop safely', () => {
  const pilot = downed(0, 0);
  const target = player('ready', 5, 0);
  player('down', 1, 0, { health: { current: 0, max: 100 } });
  player('hacking', 1, 0, { terminalId: 'armory', breachPhase: 'hack' });
  player('diving', 1, 0, { isDiving: true });
  player('', 1, 0);
  for (const seat of ['down', 'hacking', 'diving', '']) {
    assert.equal(steerRescue(pilot, seat), 'ready');
    assert.equal(pilot.input!.x, 1);
  }
  target.position.copy(pilot.position);
  assert.equal(steerRescue(pilot, 'ready'), 'ready');
  assert.deepEqual(pilot.input, { x: 0, y: 0, isShooting: false });
  pilot.away = true;
  assert.equal(steerRescue(pilot), '');
});

test('scattered wall-hugging routes on both maps finish without getting pinned', () => {
  const random = randomStream(883);
  const pilot = downed(0, 0);
  const target = player('moving', 0, 0);
  for (const arena of [ARENAS.pit, ARENAS.data_core]) {
    setCurrentLevel(arena);
    const walls = arenaWalls();
    for (let trial = 0; trial < 96; trial++) {
      for (const p of [pilot, target]) {
        p.position.set(138 * random() - 69, 0.5, 138 * random() - 69);
        walls.resolve(p.position, PLAYER_RADIUS);
      }
      const from = pilot.position.clone();
      const steps = ((from.distanceTo(target.position) + 45) * 20) / DRIFT_SPEED;
      for (let i = 0; i < steps; i++) {
        steerRescue(pilot, 'moving');
        if (!pilot.input!.x && !pilot.input!.y) break;
        PlayerControlSystem(0.05);
        PhysicsSystem(0.05);
      }
      assert.ok(pilot.position.distanceTo(target.position) <= 2, arena.name + ' route ' + trial);
    }
  }
});

test('movement noise behind a rack does not reverse a pilot at wall contact', () => {
  setCurrentLevel(ARENAS.data_core);
  const pilot = downed(0, -31.2);
  const target = player('helper', 0, -36.8);
  for (let i = 0; i < 144 * 8; i++) {
    target.position.x = i % 2 ? -0.12 : 0.12;
    steerRescue(pilot, 'helper');
    PlayerControlSystem(1 / 144);
    PhysicsSystem(1 / 144);
  }
  assert.ok(pilot.position.distanceTo(target.position) < 2.5);
});
