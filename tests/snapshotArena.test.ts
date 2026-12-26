import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Scene, Vector3 } from 'three';
import { world } from '../src/core/world.ts';
import { LifecycleSystem } from '../src/systems/LifecycleSystem.ts';
import { ParticleSystem } from '../src/systems/ParticleSystem.ts';
import { PhysicsSystem } from '../src/systems/PhysicsSystem.ts';
import { decodeSnapshot, encodeSnapshot, type SnapshotPlayer } from '../src/core/net/snapshot.ts';

// The UI state module is compiled by Svelte in production. Supply its identity
// initializer for the headless ECS, and use the game's own startup import order.
async function loadArena() {
  Object.assign(globalThis, { $state: <T>(v: T) => v });
  try {
    await import('../src/systems/EnemySystem.ts');
    return {
      ...(await import('../src/core/net/arena.ts')),
      ...(await import('../src/core/factories.ts')),
      ...(await import('../src/core/UIState.svelte.ts')),
      ...(await import('../src/core/XPManager.ts')),
      ...(await import('../src/systems/FinaleBoss.ts')),
      ...(await import('../src/systems/ChestSystem.ts')),
      ...(await import('../src/systems/AnomalySystem.ts')),
      ...(await import('../src/systems/weaponFields.ts')),
      ...(await import('../src/systems/CombatPlayers.ts')),
    };
  } finally {
    Reflect.deleteProperty(globalThis, '$state');
  }
}

function party(): SnapshotPlayer[] {
  return ['one', 'two'].map((c, index) => ({
    c,
    n: c,
    ch: 'cypher',
    p: [6 + index * 20, 0],
    v: [0, 0],
    f: 0,
    h: 100,
    m: 100,
    l: 1,
    s: 0,
    k: 0,
    d: 0,
    r: 0,
    x: 0,
    xm: 10,
    dv: 0,
  }));
}

function addParty(players: SnapshotPlayer[], local?: string) {
  return players.map((p) =>
    world.add({
      isPlayer: true,
      ...(p.c === local ? { isLocalPlayer: true } : {}),
      connectionId: p.c,
      position: new Vector3(p.p[0], 0.5, p.p[1]),
      velocity: new Vector3(),
      health: { current: p.h, max: p.m },
    }),
  );
}

function clearWorld() {
  for (const e of [...world.with('position')]) {
    e.transform?.removeFromParent();
    world.remove(e);
  }
}

test('a promoted guest resumes the last confirmed pose, elite attacks and a single boss barrage', async (t) => {
  const game = await loadArena();
  const scene = new Scene();
  t.after(() => {
    game.resetFinaleBoss(scene);
    clearWorld();
    game.resetArenaNetwork();
    game.resetGameTime();
    game.resetXPBuffer();
  });
  const players = party();
  const [firstSeat] = addParty(players);
  game.resetGameTime(510.48);
  game.bankXP(283);
  const oldBoss = game.spawnClientBoss(scene, 0, 0, 1234, 20000);
  Object.assign(oldBoss, {
    rotationY: 0.83,
    chargeTimer: 0.0001,
    barrageTimer: 1.1999,
    shockwaveTimer: 9.22,
    spawnTimer: 0.91,
    contactCooldown: 0.4,
    hitFlashTimer: 0.045,
  });
  oldBoss.velocity.set(0.6, 0, -0.4);
  const oldWave = game.triggerShockwave(scene, new Vector3(), true);
  oldWave.hitList = [firstSeat.id!];
  oldWave.lifeTimer = 1.25;
  const stalker = game.spawnEnemy(scene, 3, 4, 'stalker', 1, 1, true);
  Object.assign(stalker, {
    wavePower: 4.5,
    size: 1.38,
    moveSpeed: 3.44,
    xpValue: 14,
    health: { current: 117, max: 148 },
    dashState: 'dash',
    abilityTimer: 0.124,
    contactCooldown: 0.051,
    stunTimer: 0.091,
    spawnAnimTimer: 0,
    rotationY: -2.31,
    confusedTimer: 0.93,
    confusedBy: 'two',
  });
  stalker.velocity.set(-7.8, 0, 10.4);
  const weaver = game.spawnEnemy(scene, 4, 5, 'weaver', 1, 1, true);
  Object.assign(weaver, {
    shieldHp: 33.5,
    shieldTimer: 0.45,
    absorbHp: 12,
    shieldArc: Math.PI,
    spawnAnimTimer: 0,
  });
  const hydra = game.spawnEnemy(scene, -3, 4, 'hydra', 1, 1, true);
  Object.assign(hydra, { winding: true, telegraph: 0.132, abilityTimer: 0.132, spawnAnimTimer: 0 });
  const virus = game.spawnEnemy(scene, -7, 4, 'virus', 1, 1, true);
  virus.noSplit = true;
  const shot = game.spawnEnemyProjectile(scene, 1, 2, 0, 5, 17, 0xff44aa)!;
  shot.lifeTimer = 1.2;
  shot.maxLife = 2.25;
  const checkpoint = decodeSnapshot(encodeSnapshot(game.captureArena(5, 2, players, true)))!;
  const saved = decodeSnapshot(encodeSnapshot(game.captureArena(6, 2, players, false)))!;
  assert.equal(saved.boss!.charge, 0.001);
  assert.deepEqual(saved.fixtures?.[0].hits, ['one']);
  assert.equal(saved.enemies.filter((e) => !!e.v).length, 1);
  assert.equal(checkpoint.enemies.filter((e) => !!e.v).length, 4);

  game.resetFinaleBoss(scene);
  clearWorld();
  game.resetArenaNetwork();
  game.resetGameTime();
  game.resetXPBuffer();
  const [secondSeat, firstSeatNow] = addParty([...players].reverse());
  assert.notEqual(firstSeat.id, firstSeatNow.id);
  game.applyArena(checkpoint, scene, true);
  game.applyArena(saved, scene, false);

  const boss = world.with('isBoss').first!;
  const wave = world.with('isBossShockwave').first!;
  const bolt = world.with('isEnemyProjectile').first!;
  const restored = [...world.with('isEnemy')];
  const dash = restored.find((e) => e.enemyType === 'stalker')!;
  const shield = restored.find((e) => e.enemyType === 'weaver')!;
  const ranged = restored.find((e) => e.enemyType === 'hydra')!;
  assert.equal(restored.length, 5);
  assert.equal(world.count('isBoss'), 1);
  assert.equal(world.count('isBossShockwave'), 1);
  assert.equal(world.count('isEnemyProjectile'), 1);
  assert.deepEqual(wave.hitList, [firstSeatNow.id]);
  assert.deepEqual(dash.health, stalker.health);
  assert.equal(dash.abilityTimer, 0.124);
  assert.equal(dash.dashState, 'dash');
  assert.equal(dash.confusedBy, secondSeat.connectionId);
  assert.equal(dash.confusedTimer, 0.93);
  assert.equal(dash.stunTimer, 0.091);
  assert.equal(dash.contactCooldown, 0.051);
  assert.equal(dash.wavePower, 4.5);
  assert.equal(dash.size, 1.38);
  assert.equal(dash.xpValue, 14);
  assert.equal(dash.moveSpeed, 3.44);
  assert.deepEqual(dash.velocity.toArray(), [-7.8, 0, 10.4]);
  assert.equal(shield.shieldHp, 33.5);
  assert.equal(shield.shieldArc, Math.PI);
  assert.equal(shield.shieldTimer, 0.45);
  assert.equal(shield.absorbHp, 12);
  assert.equal(ranged.winding, true);
  assert.equal(ranged.telegraph, 0.132);
  assert.equal(ranged.abilityTimer, 0.132);
  assert.equal(restored.find((e) => e.enemyType === 'virus')?.noSplit, true);
  assert.equal(bolt.damage, 17);
  assert.equal(bolt.maxLife, 2.25);
  assert.equal(bolt.lifeTimer, 1.2);
  assert.deepEqual(game.uiState.bossHealth, { active: true, current: 1234, max: 20000 });
  assert.deepEqual(boss.health, oldBoss.health);
  assert.equal(boss.transform!.rotation.y, 0.83);
  assert.equal(boss.shockwaveTimer, 9.22);
  assert.equal(boss.spawnTimer, 0.91);
  assert.equal(boss.contactCooldown, 0.4);
  assert.equal(boss.transform!.getObjectByName('shockwaveWarning')!.visible, true);
  const warning = boss.transform!.getObjectByName('barrageWarning')!;
  assert.equal(warning.visible, true);
  assert.equal(warning.parent?.rotation.y, -0.83);
  const ring = boss.transform!.getObjectByName('ring1')!;
  const confirmed = ring.rotation.x;
  game.animateBossMirror(boss, 0.08);
  assert.notEqual(ring.rotation.x, confirmed);
  assert.equal(boss.chargeTimer, 0.001);

  // Local interpolation, impulses and particle lifetime have advanced before
  // the promotion. A second hit against the same seat must still be impossible.
  boss.position.x = 8;
  dash.position.z = 8;
  dash.stunTimer = 0;
  bolt.position.x = 2.5;
  bolt.lifeTimer = 1.267;
  wave.lifeTimer = 1.317;
  game.adoptArena();
  assert.equal(game.getGameTime(), 510.48);
  assert.equal(game.getBufferedXP(), 283);
  assert.equal(ring.rotation.x, confirmed);
  assert.equal(boss.position.x, 0);
  assert.equal(boss.netX, undefined);
  assert.equal(dash.position.z, 4);
  assert.equal(dash.stunTimer, 0.091);
  assert.equal(dash.netZ, undefined);
  assert.equal(bolt.position.x, 1);
  assert.equal(bolt.lifeTimer, 1.2);
  assert.equal(wave.lifeTimer, 1.25);
  const resumed = game.captureArena(7, 3, players, false);
  assert.deepEqual(
    resumed.enemies.map((e) => e.i),
    saved.enemies.map((e) => e.i),
  );
  assert.equal(resumed.ep[0].i, saved.ep[0].i);
  assert.equal(resumed.fixtures![0].i, saved.fixtures![0].i);
  assert.deepEqual(resumed.timers, saved.timers);
  game.FinaleBossSystem(0.03, scene);
  assert.equal(world.count('isEnemyProjectile'), 13);
  assert.equal(warning.visible, false);
  assert.equal(firstSeatNow.health!.current, 100);
  game.FinaleBossSystem(0.03, scene);
  assert.equal(world.count('isEnemyProjectile'), 13);
  assert.equal(firstSeatNow.health!.current, 100);
  // Demotion discards unsent authority-only bullets and reuses the same rig.
  game.relinquishArena();
  game.applyArena(saved, scene, true);
  assert.equal(world.count('isEnemyProjectile'), 1);
  assert.equal(world.with('isBoss').first, boss);
  game.adoptArena();
  assert.equal(world.count('isBoss'), 1);
});

test('one late snapshot cannot blink a volley, shockwave or floor panel out and back in', async (t) => {
  const game = await loadArena();
  const scene = new Scene();
  t.after(() => {
    clearWorld();
    game.resetArenaNetwork();
    game.resetGameTime();
  });
  const players = party();
  const bolt = game.spawnEnemyProjectile(scene, 0, 0, 8, 0, 9, 0xff54b9)!;
  const wave = game.triggerShockwave(scene, new Vector3(), true);
  const zone = game.createAnomalyZone(scene, 'leak', 3, 4);
  for (const e of [bolt, wave, zone]) e.lifeTimer = e.maxLife! - 0.025;
  const saved = decodeSnapshot(encodeSnapshot(game.captureArena(2, 1, players, false)))!;
  clearWorld();
  game.resetArenaNetwork();
  game.applyArena(saved, scene, true);
  const mirrors = ['isEnemyProjectile', 'isBossShockwave', 'isAnomaly'] as const;
  const original = mirrors.map((key) => world.with(key).first!);
  for (const hz of [20, 60, 144]) {
    game.applyArena(saved, scene, true);
    for (let i = 0; i < 0.3 * hz; i++) {
      PhysicsSystem(1 / hz);
      LifecycleSystem(1 / hz);
      ParticleSystem(1 / hz, scene);
    }
    for (const e of original) {
      assert.equal(world.get(e.id!), e);
      assert.equal(e.transform?.parent, scene);
      assert.ok(e.lifeTimer! <= e.maxLife!);
    }
    assert.ok(Math.abs(original[0].position.x - 0.2) < 1e-6);
  }
  const last = { ...saved, seq: 3, ep: [{ ...saved.ep[0], age: 2.499, p: [0.19, 0] }] };
  game.applyArena(last, scene, false);
  for (const [i, key] of mirrors.entries()) assert.equal(world.with(key).first, original[i]);
  LifecycleSystem(0.1);
  game.applyArena({ ...last, seq: 4, ep: [], fixtures: [] }, scene, false);
  for (const e of original) {
    assert.equal(world.get(e.id!), undefined);
    assert.equal(e.transform?.parent, null);
  }
});

test('projectile prediction stops during a stall and promotion resumes its confirmed lifetime', async (t) => {
  const game = await loadArena();
  const scene = new Scene();
  t.after(() => {
    clearWorld();
    game.resetArenaNetwork();
    game.resetGameTime();
  });
  const players = party();
  const shot = game.spawnEnemyProjectile(scene, 0, 0, 8, 0, 9, 0xff54b9)!;
  shot.lifeTimer = 2;
  const state = decodeSnapshot(encodeSnapshot(game.captureArena(1, 1, players, true)))!;
  game.relinquishArena();
  for (let i = 0; i < 12; i++) {
    PhysicsSystem(0.05);
    LifecycleSystem(0.05);
  }
  assert.equal(world.get(shot.id!)?.id, shot.id);
  assert.ok(shot.position.x <= 1 + 1e-6);
  game.applyArena(state, scene, true);
  for (let i = 0; i < 12; i++) {
    PhysicsSystem(0.05);
    LifecycleSystem(0.05);
  }
  assert.equal(world.with('isEnemyProjectile').first, shot);
  assert.ok(Math.abs(shot.position.x - 1) < 1e-6);
  const next = { ...state, seq: 2, ep: [{ ...state.ep[0], p: [0.8, 0], age: 2.1 }] };
  game.applyArena(next, scene, false);
  for (let i = 0; i < 4; i++) {
    PhysicsSystem(0.05);
    LifecycleSystem(0.05);
  }
  assert.ok(Math.abs(shot.position.x - 1.8) < 1e-6, 'Overlapping forecasts accumulated');
  game.adoptArena();
  assert.equal(shot.lifeTimer, 2.1);
  assert.equal(shot.position.x, 0.8);
  assert.equal(game.captureArena(3, 2, players, false).ep[0].i, state.ep[0].i);
  PhysicsSystem(0.03);
  LifecycleSystem(0.03);
  assert.equal(shot.position.x, 1.04);
  assert.equal(shot.lifeTimer, 2.13);
  LifecycleSystem(0.38);
  assert.equal(world.get(shot.id!), undefined);
});

test('legacy JSON high bits do not turn old ability types into split or windup flags', async (t) => {
  const game = await loadArena();
  const scene = new Scene();
  t.after(() => {
    game.resetFinaleBoss(scene);
    clearWorld();
    game.resetArenaNetwork();
  });
  const old = JSON.parse(
    JSON.stringify({
      seq: 5,
      gameTime: 38,
      players: party(),
      chests: [],
      pickups: [],
      xp: [],
      ep: [],
      boss: null,
      bossHealth: { active: false, current: 0, max: 1 },
      enemies: [
        { i: 1, t: 'virus', p: [1, 2], h: 17, f: 0, fl: 0, s: 96 },
        { i: 2, t: 'spitter', p: [1, 3], h: 10, f: 0, fl: 0, s: 34 },
      ],
    }),
  );
  game.applyArena(decodeSnapshot(encodeSnapshot(old))!, scene, true);
  const [virus, spitter] = [...world.with('isEnemy')];
  assert.equal(virus.noSplit, false);
  assert.equal(virus.winding, false);
  assert.equal(virus.wavePower, 1);
  assert.equal(virus.health!.max, 17);
  assert.equal(spitter.winding, true);
  assert.equal(spitter.telegraph, 0.45);
  assert.equal(spitter.noSplit, false);
  assert.equal(spitter.abilityKind, 'ranged');
});

test('promotion restores active marks independently, clears stale effects and never credits a retired owner', async (t) => {
  const game = await loadArena();
  const scene = new Scene();
  t.after(() => {
    game.resetWeaponFields();
    clearWorld();
    game.resetArenaNetwork();
    game.resetGameTime();
    game.resetXPBuffer();
  });
  const players = party();
  addParty(players);
  const expired = game.spawnEnemy(scene, -4, -3, 'glitch', 1, 1, true);
  const marked = game.spawnEnemy(scene, 4, 3, 'virus', 1, 1, true);
  const sibling = game.spawnEnemy(scene, 6, 0, 'firewall', 1, 1, true);
  for (const e of [expired, marked, sibling]) {
    e.chill = 0.625;
    e.confusedTimer = 0.875;
    e.confusedBy = 'two';
    game.tagDeath(e, 'shatter', 4.125, 2.47, 'one');
    game.tagDeath(e, 'neural_cascade', 8.5, 1.125, 'two');
    game.tagDeath(e, 'heap_overflow', 12, 3.33, 'gone');
  }
  game.tagDeath(expired, 'memory_leak', 6, 2, 'one');
  sibling.confusedBy = 'gone';
  game.tagDeath(sibling, 'neural_cascade', 7, 1, 'gone');
  const checkpoint = decodeSnapshot(encodeSnapshot(game.captureArena(1, 1, players, true)))!;
  expired.chill = expired.confusedTimer = 0;
  expired.leakMark = undefined;
  for (const target of [marked, sibling])
    game.tagDeath(target, 'heap_overflow', 8.125, 3.33, 'gone');
  const current = decodeSnapshot(encodeSnapshot(game.captureArena(2, 1, players, false)))!;
  for (const target of [marked, sibling]) {
    target.leakMark = undefined;
    target.chill = target.confusedTimer = 0;
  }
  const cleared = decodeSnapshot(encodeSnapshot(game.captureArena(3, 1, players, false)))!;
  assert.ok(checkpoint.enemyEffects && current.enemyEffects);
  assert.equal('enemyEffects' in cleared, false);
  clearWorld();
  game.resetArenaNetwork();
  const [host, other] = addParty([...players].reverse(), 'two');
  game.prepareCombatFrame();
  assert.equal(game.ownerOf(undefined), host);
  game.applyArena(checkpoint, scene, true);
  const [a, b, c] = [...world.with('isEnemy')];
  assert.equal(a.leakMark?.kind, 'memory_leak');
  assert.equal(a.leakMark?.owner, other.connectionId);
  assert.equal(b.leakMark?.damage, 12);
  game.applyArena(current, scene, false);
  assert.equal(a.chill, 0);
  assert.equal(a.leakMark, undefined);
  assert.equal(a.iceMark, undefined);
  assert.equal(a.jamMark, undefined);
  assert.equal(b.chill, 0.625);
  assert.equal(b.confusedTimer, 0.875);
  assert.deepEqual(b.iceMark, { kind: 'shatter', damage: 4.125, radius: 2.47, owner: 'one' });
  assert.deepEqual(b.jamMark, { kind: 'neural_cascade', damage: 8.5, radius: 1.125, owner: 'two' });
  assert.deepEqual(b.leakMark, {
    kind: 'heap_overflow',
    damage: 20.125,
    radius: 3.33,
    owner: '#retired',
  });
  assert.notEqual(b.leakMark, c.leakMark);
  assert.equal(c.confusedBy, '#retired');
  assert.equal(game.ownerOf(c.confusedBy), undefined);
  assert.equal(c.jamMark?.owner, '#retired');
  b.leakMark!.damage = 80;
  b.chill = 0;
  b.iceMark = b.jamMark = undefined;
  assert.equal(c.leakMark?.damage, 20.125);
  game.adoptArena();
  assert.equal(b.chill, 0.625);
  assert.equal(b.leakMark?.damage, 20.125);
  assert.equal(game.captureArena(4, 2, players, false).enemyEffects, current.enemyEffects);
  game.triggerDeathEffects(b);
  assert.equal(game.activeFields.length, 3);
  assert.deepEqual(
    game.activeFields.map((f) => [f.kind, game.ownerOf(f.owner)?.connectionId]),
    [
      ['heap_overflow', undefined],
      ['shatter', 'one'],
      ['neural_cascade', 'two'],
    ],
  );
  game.triggerDeathEffects(b);
  assert.equal(game.activeFields.length, 3);
  game.relinquishArena();
  game.applyArena(cleared, scene, true);
  game.adoptArena();
  assert.equal(c.chill, 0);
  assert.equal(c.iceMark, undefined);
  assert.equal(c.jamMark, undefined);
  assert.equal(c.leakMark, undefined);
  assert.equal(game.activeFields.length, 0);
});
