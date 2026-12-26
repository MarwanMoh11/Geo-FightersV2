import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { Scene, Vector3 } from 'three';
import {
  ARENAS,
  getBlockingObstacles,
  setCurrentLevel,
  type ArenaId,
} from '../src/core/LevelData.ts';
import { world } from '../src/core/world.ts';
import { ArenaCollision } from '../src/systems/arenaCollision.ts';
import { installOfflineModules } from './balance/headless.ts';

Object.assign(globalThis, { $state: <T>(v: T) => v });
const hooks = installOfflineModules();
const { uiState } = await import('../src/core/UIState.svelte.ts');
const { recalculateStats } = await import('../src/core/loadout.ts');
const {
  acceptInput,
  makeInput,
  remotePlayers,
  resetInputBuild,
  setPlayerPosition,
  spawnParty,
  HostPlayerSmoothingSystem,
  NetSmoothingSystem,
} = await import('../src/core/net/players.ts');
const { AimSystem } = await import('../src/systems/AimSystem.ts');
const { PlayerControlSystem } = await import('../src/systems/PlayerControlSystem.ts');
const { PhysicsSystem } = await import('../src/systems/PhysicsSystem.ts');
hooks.deregister();
Reflect.deleteProperty(globalThis, '$state');

let now = 1000;
beforeEach(() => {
  now = 1000;
  mock.method(performance, 'now', () => now);
  resetInputBuild();
});
afterEach(() => {
  mock.restoreAll();
  remotePlayers.clear();
  for (const e of [...world.with('position')]) world.remove(e);
  setCurrentLevel(ARENAS.pit);
});

// Exercise the actual guest integration, two-decimal wire poses and host
// checks with one clock. No room, server, renderer or socket is needed.
function pilots(arena: ArenaId, x: number, z: number) {
  setCurrentLevel(ARENAS[arena]);
  spawnParty(new Scene(), []);
  const walls = new ArenaCollision(getBlockingObstacles(), 0.8);
  Object.assign(uiState, {
    isMultiplayer: true,
    isHost: false,
    gameState: 'PLAYING',
    selectedCharacter: 'lash',
    activeProtocolId: 'momentum_engine',
    permanentUpgrades: { moveSpeed: 6 },
    shrineSpeedTimer: 10,
    overloadActive: true,
    insideDefragZone: false,
  });
  const pilot = world.add({
    isLocalPlayer: true,
    isPlayer: true,
    character: 'lash',
    level: 6,
    spentUpgrades: 5,
    health: { current: 100, max: 100 },
    position: new Vector3(x, 0.5, z),
    velocity: new Vector3(),
    input: { x: Math.SQRT1_2, y: Math.SQRT1_2, isShooting: false },
    aimTarget: new Vector3(),
    passiveSlots: [{ passiveId: 'speed_boosters', level: 5 }],
    weaponSlots: [{ weaponId: 'monowire_lash', level: 1 }],
  });
  recalculateStats(pilot);
  const mirror = world.add({
    isPlayer: true,
    connectionId: 'guest',
    character: pilot.character,
    level: pilot.level,
    health: { current: 100, max: 100 },
    position: pilot.position.clone(),
    velocity: new Vector3(),
    stats: pilot.stats,
    passiveSlots: pilot.passiveSlots,
    weaponSlots: pilot.weaponSlots,
    netX: x,
    netZ: z,
    netAt: now,
    netGrace: 8,
  });
  remotePlayers.set('guest', mirror);
  let seq = 0;
  function step(hz: number) {
    uiState.isHost = false;
    AimSystem();
    PlayerControlSystem(1 / hz);
    PhysicsSystem(1 / hz);
    now += 1000 / hz;
  }
  function report() {
    const row = makeInput(pilot, ++seq, now);
    uiState.isHost = true;
    return row;
  }
  function frame(hz: number) {
    step(hz);
    return report();
  }
  function deliver(row: ReturnType<typeof makeInput>) {
    acceptInput('guest', row);
    assert.equal(mirror.netSeq, row.seq);
    assert.equal(mirror.correctionAt, undefined);
    assert.deepEqual([mirror.netX, mirror.netZ], [row.position.x, row.position.z]);
  }
  return { walls, pilot, mirror, frame, step, report, deliver };
}

test('a 20 Hz Lash sprint slides around cover and the next report keeps moving forward', () => {
  const { pilot, mirror, frame, deliver, walls } = pilots('data_core', 8.2, -8.28);
  const row = frame(20);
  assert.equal(pilot.velocity.length(), 24.427734375);
  assert.deepEqual(row.position, { x: 8.69, z: -7.26 });
  assert.ok(walls.blocksShot(8.2, -8.28, row.position, 0.6));
  assert.ok(!walls.blocksShot(8.2, -8.28, row.position, 0));
  deliver(row);
  const cost = 8 + (12 * pilot.stats!.moveSpeed + 2) / 20 - mirror.netGrace!;
  assert.ok(cost > Math.hypot(0.49, 1.02) && cost <= pilot.velocity.length() / 20);
  deliver(frame(20));
  assert.equal(mirror.netX, 9.56);
});

for (const [arena, x, z] of [
  ['data_core', 8.2, -8.28],
  ['pit', -5.8, -15.28],
] as const) {
  for (const hz of [20, 60, 144]) {
    test(`${arena} accepts a corner slide across a 100 ms reporting gap at ${hz} Hz`, () => {
      const { walls, frame, deliver } = pilots(arena, x, z);
      for (let i = 1; i < Math.round(hz * 0.1); i++) frame(hz);
      const row = frame(hz);
      assert.ok(walls.blocksShot(x, z, row.position, 0.6));
      assert.ok(!walls.blocksShot(x, z, row.position, 0));
      deliver(row);
    });
  }
}

for (const mode of ['arriving', 'lost', 'lost at 144 Hz', 'lost without history']) {
  test(`125 ms corner turn with intermediate reports ${mode}`, () => {
    const { walls, pilot, mirror, step, report, deliver } = pilots('data_core', 8.2, -8.8);
    deliver(report());
    // Five frames down, five down-right, eight right. Although each physics
    // step is legal, the chord between the first and last centers hits the wall.
    for (let i = 1; i <= 18; i++) {
      pilot.input!.x = i <= 5 ? 0 : i <= 10 ? Math.SQRT1_2 : 1;
      pilot.input!.y = i <= 5 ? 1 : i <= 10 ? Math.SQRT1_2 : 0;
      step(144);
      if (i < 18 && i % 5 !== 0 && mode !== 'lost at 144 Hz') continue;
      const row = report();
      if (mode === 'arriving' && i === 10) deliver(row);
      if (i < 18) continue;
      assert.deepEqual(row.position, { x: 9.95, z: -7.2 });
      assert.ok(walls.blocksShot(8.2, -8.8, row.position, 0));
      assert.ok(row.turns && row.turns.length <= 12 && row.turns.every(Number.isInteger));
      if (mode === 'lost without history') {
        acceptInput('guest', { ...row, turns: undefined });
        assert.equal(mirror.correctionAt, now);
        assert.deepEqual([mirror.netX, mirror.netZ], [8.2, -8.8]);
      } else {
        deliver(row);
        if (mode !== 'arriving') {
          const cost = 10 - mirror.netGrace!;
          assert.ok(cost > Math.hypot(1.75, 1.6) && cost < 3.1);
        }
      }
    }
  });
}

for (const [name, z, end, budget, turns] of [
  ['straight through a solid block', -11, { x: 15.8, z: -11 }, 8, [820, -1100, 1580, -1100]],
  ['within budget only along the blocked chord', -8.28, { x: 8.69, z: -7.26 }, 1.16, undefined],
  ['over budget across two plausible legs', -8.8, { x: 9.95, z: -7.2 }, 2.45, [860, -727]],
  ['ending inside pilot clearance', -8.8, { x: 9.95, z: -7.3 }, 8, [860, -727]],
] as const) {
  test(`host rejects movement ${name}`, () => {
    const { pilot, mirror } = pilots('data_core', 8.2, z);
    mirror.netGrace = budget;
    assert.ok(Math.hypot(end.x - 8.2, end.z - z) < budget);
    const row = makeInput(pilot, 3, now);
    uiState.isHost = true;
    acceptInput('guest', { ...row, position: end, turns });
    assert.equal(mirror.correctionAt, now);
    assert.deepEqual([mirror.netX, mirror.netZ], [8.2, z]);
    assert.equal(mirror.netGrace, budget);
  });
}

test('only missing sequences can contribute positions to a recovered route', () => {
  const { pilot, mirror, deliver } = pilots('data_core', 8.2, -8.8);
  mirror.netSeq = 3;
  // The first pair was already consumed. The second is a legal corner
  // contact rounded to 0.798 units from the wall on the wire.
  const row = {
    ...makeInput(pilot, 5, now),
    position: { x: 9.95, z: -7.2 },
    turns: [0, 2000, 831, -760],
  };
  uiState.isHost = true;
  deliver(row);
  acceptInput('guest', { ...row, seq: 6, position: { x: 8.2, z: -8.8 } });
  assert.equal(mirror.correctionAt, now);
  assert.deepEqual([mirror.netX, mirror.netZ], [9.95, -7.2]);
});

test('malformed, oversized and embedded turn data cannot authorize a shortcut', () => {
  const { pilot, mirror } = pilots('data_core', 8.2, -8.8);
  const row = { ...makeInput(pilot, 9, now), position: { x: 9.95, z: -7.2 } };
  uiState.isHost = true;
  for (const turns of [
    null,
    '860,-727',
    [],
    [860],
    [860, -727, 0],
    [860.2, -727],
    [860, NaN],
    [860, Infinity],
    ['860', -727],
    [900, -800],
    [865, -740],
    [8000, 0, 860, -727],
    Array(7).fill([860, -727]).flat(),
  ]) {
    mirror.netSeq = 7;
    mirror.correctionAt = undefined;
    acceptInput('guest', { ...row, turns });
    assert.equal(mirror.correctionAt, now);
    assert.deepEqual([mirror.netX, mirror.netZ], [8.2, -8.8]);
  }
});

test('straight or stationary movement sends no history and the host skips it on clear paths', () => {
  const { pilot, report, deliver } = pilots('pit', 0, 0);
  for (let i = 0; i < 15; i++) {
    pilot.position.set(i * 0.1813, 0.5, i * 0.0947);
    assert.ok(!('turns' in report()));
  }
  pilot.position.z += 1;
  const turn = report();
  assert.equal(turn.turns?.length, 12);
  assert.ok(!('turns' in report()));
  Object.defineProperty(turn, 'turns', {
    get() {
      throw new Error('unexpected history access');
    },
  });
  deliver(turn);
});

test('corrections, session resets, life changes, dives and long pauses clear the local trail', () => {
  const { pilot, report } = pilots('pit', 0, 0);
  for (const transition of [
    () => setPlayerPosition(pilot, 1, 0),
    resetInputBuild,
    () => {
      pilot.health!.current = 0;
    },
    () => {
      pilot.health!.current = 100;
    },
    () => {
      pilot.isDiving = true;
      report();
      pilot.isDiving = false;
    },
    () => {
      now += 500;
    },
  ]) {
    pilot.position.set(0, 0.5, 0);
    report();
    pilot.position.x = 1;
    report();
    transition();
    pilot.position.z = 1;
    assert.ok(!('turns' in report()));
  }
});

for (const [side, ease] of [
  ['host', HostPlayerSmoothingSystem],
  ['observer', NetSmoothingSystem],
] as const) {
  for (const hz of [20, 60, 144]) {
    test(side + ' smooths an accepted 125ms corner turn outside cover at ' + hz + ' Hz', () => {
      const { mirror, walls } = pilots('data_core', 8.2, -8.8);
      mirror.netX = 9.95;
      mirror.netZ = -7.2;
      for (let i = 0; i < hz; i++) {
        ease(1 / hz);
        const check = mirror.position.clone();
        walls.resolve(check, 0.8);
        assert.ok(check.distanceTo(mirror.position) < 1e-8, 'Smoothed pose entered the pillar');
      }
      assert.ok(
        mirror.position.distanceTo(new Vector3(9.95, 0.5, -7.2)) < 0.001,
        'Pilot stuck against wall',
      );
    });
  }
}

test('a guest sees a boosted teammate stop at the wall even when the last velocity is still pointing into it', () => {
  const { pilot, mirror, frame, deliver } = pilots('data_core', 8.2, -11);
  pilot.input!.x = 1;
  pilot.input!.y = 0;
  uiState.insideDefragZone = true;
  deliver(frame(60));
  assert.ok(Math.abs(mirror.velocity.x - pilot.velocity.x) < 0.01);
  uiState.netRtt = 150;
  for (let i = 0; i < 20; i++) {
    now += 1000 / 60;
    NetSmoothingSystem(1 / 60);
    assert.ok(Math.abs(mirror.position.x - 8.2) < 0.001, 'Extrapolation crossed the wall');
  }
});
