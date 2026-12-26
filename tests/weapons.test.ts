import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { Scene, Vector3 } from 'three';
import { installOfflineModules } from './balance/headless.ts';
import { world, type Entity } from '../src/core/world.ts';
import { encodeSnapshot, decodeSnapshot } from '../src/core/net/snapshot.ts';
import {
  activeFields,
  advanceFields,
  applyFields,
  captureFields,
  placeField,
  resetWeaponFields,
  FIELD_LIMIT,
} from '../src/systems/weaponFields.ts';

Object.assign(globalThis, { $state: <T>(v: T) => v });
installOfflineModules();
const { EnemySystem } = await import('../src/systems/EnemySystem.ts');
const { uiState } = await import('../src/core/UIState.svelte.ts');
const { getDefaultStats } = await import('../src/core/PlayerStats.ts');
const { createWeapon } = await import('../src/core/loadout.ts');
const { WEAPONS } = await import('../src/core/WeaponRegistry.ts');
const { WeaponSystem } = await import('../src/systems/WeaponSystem.ts');
const { OrbitalSystem } = await import('../src/systems/OrbitalSystem.ts');
const { prepareCombatFrame, hitPlayer, drainLeak, activateOverload } =
  await import('../src/systems/CombatPlayers.ts');
const { CollisionSystem, handleEnemyDeath } = await import('../src/systems/CollisionSystem.ts');
const { PhysicsSystem } = await import('../src/systems/PhysicsSystem.ts');
const { LifecycleSystem } = await import('../src/systems/LifecycleSystem.ts');
const { advanceFlight, turnBack, surgeDamage } = await import('../src/systems/weaponMotion.ts');
const { renderFields, hideFieldArt } = await import('../src/systems/fieldArt.ts');
const { captureArena, applyArena, adoptArena, resetArenaNetwork } =
  await import('../src/core/net/arena.ts');
const { OverloadSystem, resetOverloads } = await import('../src/systems/OverloadSystem.ts');
const { spawnBlastFX, spawnChainArc, renderCombatEffects, resetCombatEffects } =
  await import('../src/systems/combatEffects.ts');
const { capturePlayers, applyPlayers } = await import('../src/core/net/players.ts');
const dt = 1 / 60,
  scene = new Scene();
const random = Math.random;
function place(parts: Partial<Entity>, x = 0, z = 0) {
  return world.add({ position: new Vector3(x, 0.5, z), velocity: new Vector3(), ...parts });
}
function foe(x: number, z = 0, hp = 90) {
  return place(
    {
      isEnemy: true,
      enemyType: 'glitch',
      moveSpeed: 2,
      rotationY: 0,
      health: { current: hp, max: hp },
      xpValue: 3,
    },
    x,
    z,
  );
}
function setup(id: string) {
  const owner = place({
    isLocalPlayer: true,
    isPlayer: true,
    health: { current: 100, max: 100 },
    character: 'cypher',
    connectionId: 'pilot',
    playerName: 'P',
    stats: getDefaultStats({}),
    aimTarget: new Vector3(8, 0.5, 0),
    weaponSlots: [{ weaponId: id, level: 1 }],
    level: 1,
    kills: 0,
    xp: 0,
    xpMax: 10,
    score: 0,
  });
  const gun = createWeapon(owner, id)!;
  prepareCombatFrame();
  return { owner, gun };
}
function step() {
  WeaponSystem(dt, scene);
  OrbitalSystem(dt);
  PhysicsSystem(dt);
  CollisionSystem(scene, dt);
  LifecycleSystem(dt);
}
function clear() {
  resetOverloads();
  resetCombatEffects();
  resetArenaNetwork();
  resetWeaponFields();
  hideFieldArt();
  for (const e of [...world.with('position')]) world.remove(e);
  scene.clear();
}
beforeEach(() => {
  Math.random = () => 0.72;
  Object.assign(uiState, {
    gameState: 'PLAYING',
    corruption: 0,
    peerId: 'pilot',
    isMultiplayer: false,
    isHost: false,
    overloadActive: false,
    showUpgrade: false,
    showProtocolChoice: false,
    gameTime: 0,
    playerName: 'P',
    creditsCollected: 0,
    permanentUpgrades: {},
    kills: 0,
  });
});
afterEach(() => {
  clear();
  Math.random = random;
});
test('all base and evolved weapons produce a real attack with finite poses', () => {
  for (const id of Object.keys(WEAPONS)) {
    const { gun } = setup(id);
    foe(2, 0, 2000);
    for (let i = 0; i < 7; i++) foe(3 + i, i - 3, 2000);
    WeaponSystem(dt, scene);
    const bullets = [...world.with('isProjectile')];
    assert.ok(bullets.length || activeFields.length, id + ' fired nothing');
    assert.ok(gun.weapon!.cooldownTimer > 0, id);
    for (const b of bullets)
      assert.ok(Number.isFinite(b.damage! + b.velocity.length() + b.position.length()), id);
    for (let i = 0; i < 36; i++) step();
    for (const e of world.with('position')) assert.ok(Number.isFinite(e.position.length()), id);
    clear();
  }
});
test('bombardment targets different locations, waits and damages exactly once after a handoff', () => {
  setup('saturation_strike');
  const enemies = [foe(7), foe(-8), foe(0, 9), foe(0, -10), foe(16)];
  step();
  assert.equal(world.count('isProjectile'), 0);
  assert.equal(new Set(activeFields.map((f) => f.position.x + ',' + f.position.z)).size, 5);
  assert.ok(enemies.every((e) => e.health!.current === 90));
  const frame = encodeSnapshot(captureArena(1, 2, capturePlayers(true), true));
  const remote = decodeSnapshot(frame);
  assert.ok(remote);
  assert.ok(remote.fields);
  const wire = JSON.stringify(remote.fields);
  for (const e of enemies) world.remove(e);
  uiState.isMultiplayer = true;
  applyArena(remote, scene, true);
  advanceFields(1);
  assert.equal(activeFields.length, 0);
  uiState.isHost = true;
  adoptArena();
  assert.equal(JSON.stringify(captureFields(remote.players)), wire);
  prepareCombatFrame();
  for (let i = 0; i < 31; i++) CollisionSystem(scene, dt);
  const hp = [...world.with('isEnemy')].map((e) => e.health?.current);
  assert.deepEqual(hp, [35, 35, 35, 35, 35]);
  const spent = captureFields(remote.players);
  applyFields(spent, remote.players);
  for (let i = 0; i < 20; i++) CollisionSystem(scene, dt);
  assert.deepEqual(
    [...world.with('isEnemy')].map((e) => e.health?.current),
    hp,
  );
  assert.equal(activeFields.length, 0);
});
test('memory tags through multiple nonlethal hits, then bursts after the target dies', () => {
  const { owner } = setup('memory_leak');
  const a = foe(2),
    b = foe(5),
    near = foe(2, 1);
  for (let i = 0; i < 14; i++) step();
  assert.ok(a.leakMark && b.leakMark);
  assert.equal(near.health!.current, 90);
  assert.equal(activeFields.length, 0);
  a.health!.current = 0;
  handleEnemyDeath(a, scene, 'memory_leak', 0x124433, owner.connectionId);
  assert.equal(activeFields.length, 1);
  for (let i = 0; i < 9; i++) CollisionSystem(scene, dt);
  assert.equal(near.health!.current, 90);
  for (let i = 0; i < 4; i++) CollisionSystem(scene, dt);
  assert.equal(near.health!.current, 82);
  assert.equal(owner.kills, 1);
});
test('hijack, cold and proximity mines apply their respective effects in combat', () => {
  setup('neural_cascade');
  let target = foe(2);
  step();
  assert.ok(target.confusedTimer! > 0 && target.jamMark);
  clear();
  setup('cryo_foam_disperser');
  target = foe(2);
  for (let i = 0; i < 20; i++) step();
  assert.ok(target.chill! > 0.46 && activeFields.some((f) => f.kind === 'cryo_foam_disperser'));
  clear();
  setup('fission_lattice');
  foe(2);
  for (let i = 0; i < 10; i++) step();
  assert.equal(activeFields.length, 3);
  const f = activeFields[0];
  const other = foe(f.position.x, f.position.z);
  for (let i = 0; i < 13; i++) step();
  assert.ok(other.health!.current < 90);
});
test('returning weapons can hit again, radial volleys split, and curse changes damage', () => {
  for (const id of ['echo_javelin', 'nanofiber_guillotine']) {
    setup(id);
    const target = foe(4);
    WeaponSystem(dt, scene);
    const b = world.with('isProjectile').first!;
    b.position.set(6, 0.5, 0);
    b.projectile!.hitList.push(target.id!);
    assert.equal(turnBack(b), true);
    assert.equal(turnBack(b), false);
    assert.equal(b.projectile!.hitList.length, 0);
    advanceFlight(b, dt);
    assert.ok(b.velocity.x < 0);
    clear();
  }
  setup('omega_pulse');
  WeaponSystem(dt, scene);
  assert.equal(
    new Set(
      [...world.with('isProjectile')].map((b) => Math.atan2(b.velocity.x, b.velocity.z).toFixed(2)),
    ).size,
    8,
  );
  assert.equal(surgeDamage('overclock_engine', 8, 1.25, 1), 10);
  assert.ok(
    surgeDamage('runaway_singularity', 20, 1, 200) > surgeDamage('runaway_singularity', 20, 1, 1),
  );
});
test('Titan absorbs knockback while taking the correct damage', () => {
  const { owner } = setup('orbital_kill_ping');
  owner.character = 'titan';
  owner.stats!.armor = 2;
  assert.equal(hitPlayer(owner, 8, 0.2, 1, 0, 12), true);
  assert.equal(owner.health!.current, 94);
  assert.equal(owner.knockback!.length(), 0);
});
test('field visuals stay batched and malformed field data cannot create live damage', () => {
  for (let i = 0; i < 200; i++) placeField('saturation_strike', i, 0, 3, 8, 'pilot', 0.23);
  assert.equal(activeFields.length, FIELD_LIMIT);
  renderFields(scene);
  const root = scene.getObjectByName('weapon-fields')!;
  assert.ok(root.children.length <= 5);
  applyFields(
    [
      [0, -1, 0, 0, 100, 44, 0, 500, 20, 0, 2],
      [1, 0, 0, 0, Infinity, 0, 0, 50, 30, 0, 0],
    ],
    [],
  );
  renderFields(scene);
  assert.equal(activeFields.length, 0);
  assert.equal(root.visible, false);
});

test('Flux echoes each result once across host promotion, without reapplying the original cast', () => {
  for (const effect of ['nuke', 'frenzy', 'heal', 'gold'] as const) {
    const { owner } = setup('overclock_engine');
    uiState.isMultiplayer = uiState.isHost = true;
    uiState.overloadActive = false;
    uiState.overloadCharge = 100;
    owner.character = 'flux';
    const target = foe(9, 0, 1500);
    CollisionSystem(scene, dt);
    Math.random = () => 0.1;
    assert.equal(activateOverload(owner), true);
    assert.equal(activateOverload(owner), false);
    assert.equal(owner.ultimateEcho, true);
    owner.ultimateEffect = effect;
    OverloadSystem(dt, scene);
    if (effect === 'nuke') assert.equal(target.health!.current, 900);
    if (effect === 'gold') assert.equal(owner.runCredits, 60);
    if (effect === 'heal') owner.health!.current = 25;
    const frame = capturePlayers(true);
    assert.equal(frame[0].echo, true);
    frame[0].ult = 3.99;
    resetOverloads();
    uiState.isHost = false;
    owner.ultimateEcho = false;
    applyPlayers(frame);
    OverloadSystem(dt, scene);
    assert.equal(owner.ultimateEcho, true);
    if (effect === 'gold') assert.equal(owner.runCredits, 60);
    if (effect === 'heal') assert.equal(owner.health!.current, 25);
    uiState.isHost = true;
    OverloadSystem(dt, scene);
    assert.equal(owner.ultimateEcho, false);
    const spent = capturePlayers(true);
    assert.equal(spent[0].echo, undefined);
    resetOverloads();
    applyPlayers(spent);
    OverloadSystem(dt, scene);
    assert.equal(target.health!.current, effect === 'nuke' ? 600 : 1500);
    assert.equal(owner.runCredits ?? 0, effect === 'gold' ? 90 : 0);
    assert.equal(owner.health!.current, effect === 'heal' ? 75 : 100);
    assert.equal(Math.ceil(owner.ultimateTime!), effect === 'frenzy' ? 6 : 4);
    clear();
  }
});

test('Flux does not always echo and death cancels pending effects', () => {
  const { owner } = setup('overclock_engine');
  owner.character = 'flux';
  uiState.overloadCharge = 100;
  assert.equal(activateOverload(owner), true);
  assert.equal(owner.ultimateEcho, false);
  owner.ultimateEcho = true;
  owner.health!.current = 0;
  OverloadSystem(dt, scene);
  assert.equal(owner.ultimateEcho, false);
  assert.equal(owner.ultimateTime, 0);
});

test('an expired explosive hits the end of its path once and a guest never deals damage', () => {
  for (const mirror of [true, false]) {
    uiState.isMultiplayer = mirror;
    setup('cryo_foam_disperser');
    const target = foe(7, 1.38);
    WeaponSystem(dt, scene);
    const b = world.with('isProjectile').first!;
    b.position.set(7, 0.5, 0);
    b.prevShotX = 6;
    b.prevShotZ = 0;
    b.lifeTimer = b.maxLife;
    CollisionSystem(scene, dt);
    assert.equal(world.get(b.id!), undefined);
    assert.equal(activeFields.length, mirror ? 0 : 1);
    assert.equal(target.health!.current, mirror ? 90 : 90 - b.damage!);
    assert.equal(!!target.chill, !mirror);
    clear();
  }
});

test('the client predicts Tesla arcs and resonance bounces without changing combat state', () => {
  uiState.isMultiplayer = true;
  for (const id of ['tesla_matrix', 'resonance_storm']) {
    setup(id);
    const a = foe(3),
      b = foe(3, 4);
    WeaponSystem(dt, scene);
    const shot = world.with('isProjectile').first!;
    shot.prevShotX = 1;
    shot.prevShotZ = 0;
    shot.position.set(4, 0.5, 0);
    CollisionSystem(scene, dt);
    assert.equal(a.health!.current, 90);
    assert.equal(b.health!.current, 90);
    assert.ok(a.hitFlashTimer);
    if (id === 'tesla_matrix') {
      renderCombatEffects(scene, dt);
      assert.ok(b.hitFlashTimer);
      assert.equal(
        (scene.getObjectByName('chain-lightning') as import('three').InstancedMesh).count,
        1,
      );
    } else {
      assert.equal(shot.projectile!.ricochetLeft, 31);
      assert.ok(shot.velocity.z > 0);
      assert.equal(world.get(shot.id!), shot);
    }
    clear();
  }
});

test('a dense volley has a fixed art budget, fades fully, and tears down without ECS entities', () => {
  const a = new Vector3(),
    b = new Vector3(2, 0, 5);
  for (let i = 0; i < 1000; i++) {
    spawnBlastFX(a, 4, 0xffad49);
    spawnChainArc(a, b);
  }
  renderCombatEffects(scene, dt);
  const root = scene.getObjectByName('combat-effects')!;
  assert.deepEqual(
    root.children.map((obj) => (obj as import('three').InstancedMesh).count),
    [96, 80],
  );
  assert.equal(world.count('isParticle'), 0);
  for (let i = 0; i < 26; i++) renderCombatEffects(scene, dt);
  assert.equal(root.visible, false);
  resetCombatEffects();
  assert.equal(scene.getObjectByName('combat-effects'), undefined);
});

test('secondary hijacks spread at lower power, and expired status marks lose their owners', () => {
  setup('neural_cascade');
  const target = foe(7);
  placeField('neural_cascade', 7, 0, 3, 5, 'pilot', 0.02);
  CollisionSystem(scene, 0.03);
  assert.equal(target.jamMark?.damage, 3);
  assert.equal(target.confusedBy, 'pilot');
  target.iceMark = { kind: 'shatter', owner: 'retired', damage: 23, radius: 2 };
  target.chill = 0.001;
  target.confusedTimer = 0.001;
  EnemySystem(dt, scene);
  assert.equal(target.iceMark, undefined);
  assert.equal(target.jamMark, undefined);
  assert.equal(target.confusedBy, undefined);
});

test('a pulse stays ready through an empty approach and fires on the first tick in range', () => {
  for (const id of ['signal_hijacker', 'emp_pulse_node', 'blackout_field']) {
    const { gun } = setup(id);
    const target = foe(14);
    for (let i = 0; i < 12; i++) step();
    assert.equal(gun.weapon!.cooldownTimer, 0);
    target.position.x = 3;
    step();
    assert.ok(gun.weapon!.cooldownTimer > 0);
    if (id === 'signal_hijacker') assert.equal(target.confusedTimer, 3);
    else assert.ok(target.stunTimer);
    clear();
  }
});

test('adopting the host role keeps the next Nova pulse due and Lash contacts spent', () => {
  const { owner } = setup('emp_pulse_node');
  uiState.isMultiplayer = true;
  uiState.isHost = false;
  owner.character = 'nova';
  owner.ultimateTime = uiState.overloadTimer = 3;
  owner.aftershockTimer = 0.39;
  const target = foe(2, 0, 400);
  const tear = place({ isLashTear: true, hitList: [] }, 2, 0);
  const rows = capturePlayers(false);
  assert.equal(rows[0].pulse, 390);
  owner.aftershockTimer = 0;
  applyPlayers(rows);
  CollisionSystem(scene, dt);
  OverloadSystem(dt, scene);
  assert.deepEqual(tear.hitList, [target.id]);
  assert.equal(target.health!.current, 400);
  uiState.isHost = true;
  CollisionSystem(scene, dt);
  assert.equal(target.health!.current, 400);
  OverloadSystem(dt, scene);
  assert.equal(target.health!.current, 370);
  CollisionSystem(scene, dt);
  OverloadSystem(dt, scene);
  assert.equal(target.health!.current, 370);
});

test('vault rules follow in-place grants without per-shot merging or duplicate effects', async () => {
  const { EXPLOITS, getActiveExploitBehaviours, formatBehaviourTag, tryGrantRootkit } =
    await import('../src/core/ExploitRegistry.ts');
  const pilot: Pick<Entity, 'exploitSlots'> = { exploitSlots: [null, null, null] };
  const mods = () => getActiveExploitBehaviours(pilot.exploitSlots);
  assert.deepEqual(mods(), {});
  const all = new Set(EXPLOITS.map((def) => def.behaviour.key));
  assert.equal(all.size, 7);
  for (const def of EXPLOITS) {
    pilot.exploitSlots![0] = def;
    assert.ok(formatBehaviourTag(def));
    assert.deepEqual(mods(), { [def.behaviour.key]: def.behaviour.params });
    assert.equal(mods(), mods());
    pilot.exploitSlots![1] = def;
    assert.deepEqual(mods(), { [def.behaviour.key]: def.behaviour.params });
    pilot.exploitSlots![1] = null;
  }
  pilot.exploitSlots = [];
  for (let i = 0; i < 3; i++) pilot.exploitSlots.push(null);
  for (let i = 0; i < 3; i++) {
    assert.ok(tryGrantRootkit(pilot, 'bank', true));
    assert.equal(Object.keys(mods()).length, i + 1);
  }
  assert.equal(tryGrantRootkit(pilot, 'bank', false), null);
});

test('a pooled splash kill credits its pilot, cannot seed itself or award the same enemy twice', async () => {
  const { getExploitById } = await import('../src/core/ExploitRegistry.ts');
  const { owner } = setup('emp_pulse_node');
  const other = place(
    {
      isPlayer: true,
      connectionId: 'squad',
      health: { current: 100, max: 100 },
      exploitSlots: [getExploitById('caustic_pool')!],
    },
    -6,
  );
  prepareCombatFrame();
  const target = foe(8);
  handleEnemyDeath(target, scene, 'saturation_strike', 0xffffff, 'squad');
  handleEnemyDeath(target, scene, 'saturation_strike', 0xffffff, 'squad');
  assert.equal(activeFields.length, 1);
  assert.equal(activeFields[0].kind, 'caustic_pool');
  assert.equal(activeFields[0].owner, 'squad');
  assert.equal(activeFields[0].damage, 25);
  assert.equal(other.kills, 1);
  assert.equal(owner.kills, 0);
  const bystander = foe(10, 0, 2);
  for (let i = 0; i < 15; i++) CollisionSystem(scene, dt);
  assert.equal(world.get(bystander.id!), undefined);
  assert.equal(other.kills, 2);
  assert.equal(activeFields.length, 1);
  assert.equal(activeFields[0].damage, 25);
  handleEnemyDeath(foe(14), scene, 'rocket', 0xffffff, 'pilot');
  assert.equal(activeFields.length, 1);
  assert.equal(owner.kills, 1);
});

test('a leak credits the nearest living pilot and multiplies that pilot’s credit drop once', async () => {
  const { AnomalySystem, resetAnomalySystem } = await import('../src/systems/AnomalySystem.ts');
  const { owner } = setup('emp_pulse_node');
  uiState.isHost = uiState.isMultiplayer = true;
  const guest = place(
    {
      isPlayer: true,
      connectionId: 'wing',
      health: { current: 80, max: 80 },
      kills: 0,
    },
    4,
  );
  place({ isAnomaly: true, anomalyType: 'leak', size: 6 }, 8);
  const target = foe(8, 0, 1);
  resetAnomalySystem();
  prepareCombatFrame();
  // Force the ordinary 2-credit drop without an elite bonus.
  Math.random = () => 0.05;
  AnomalySystem(dt, scene);
  assert.equal(world.get(target.id!), undefined);
  assert.equal(owner.kills, 0);
  assert.equal(guest.kills, 1);
  assert.equal(guest.runCredits, 10);
  assert.equal(guest.health?.current, 80);
  // The player list was prepared before this down. A ghost must not get credit.
  guest.health!.current = 0;
  foe(8, 0, 1);
  AnomalySystem(dt, scene);
  assert.equal(owner.kills, 1);
  assert.equal(guest.kills, 1);
  assert.equal(guest.runCredits, 10);
  resetAnomalySystem();
});

test('Overclock Module banks real hits and Hardlight Shell spends a full meter exactly once', async () => {
  const { getExploitById } = await import('../src/core/ExploitRegistry.ts');
  const { owner } = setup('emp_pulse_node');
  owner.exploitSlots = [getExploitById('overclock_module')!, getExploitById('hardlight_shell')!];
  owner.health!.current = 15;
  uiState.overloadCharge = 92;
  const take = () => hitPlayer(owner, 10, 0.6, 1, 0, 0);
  assert.equal(take(), true);
  assert.equal(owner.health!.current, 5);
  assert.equal(uiState.overloadCharge, 100);
  assert.equal(take(), false);
  owner.invulnTimer = 0;
  assert.equal(take(), true);
  assert.equal(owner.invulnTimer, 2);
  assert.equal(owner.health!.current, 1);
  assert.equal(uiState.overloadCharge, 0);
  assert.equal(owner.overcharge, 0);
  assert.match(uiState.toast, /Hardlight Shell/);
  owner.invulnTimer = 0;
  uiState.overloadCharge = 99;
  assert.equal(take(), true);
  assert.equal(owner.health!.current, 0);
  assert.equal(uiState.overloadCharge, 99);
});

test('a guest shell uses only that guest’s charge and cannot trigger during Overclock', async () => {
  const { getExploitById } = await import('../src/core/ExploitRegistry.ts');
  const { owner } = setup('emp_pulse_node');
  uiState.overloadCharge = 29;
  const pilot = place(
    {
      health: { current: 5, max: 100 },
      connectionId: 'guest',
      isPlayer: true,
      overcharge: 100,
      exploitSlots: [getExploitById('hardlight_shell')!],
    },
    -6,
  );
  hitPlayer(pilot, 15, 0.8, 1, 0, 0);
  assert.equal(pilot.health!.current, 1);
  assert.equal(pilot.overcharge, 0);
  assert.equal(uiState.overloadCharge, 29);
  assert.equal(owner.health!.current, 100);
  pilot.ultimateTime = 2;
  pilot.invulnTimer = 0;
  pilot.overcharge = 100;
  hitPlayer(pilot, 15, 0.8, 1, 0, 0);
  assert.equal(pilot.health!.current, 0);
  assert.equal(pilot.overcharge, 100);
});

test('checkpoint restores cooldowns in slot order and live frames never rewind predicted shots', () => {
  const { owner, gun } = setup('emp_pulse_node');
  const extra = createWeapon(owner, 'saturation_strike')!;
  owner.weaponSlots!.unshift({ weaponId: 'saturation_strike', level: 1 });
  Object.assign(gun.weapon!, { cooldownTimer: 0.579, critClock: 0.613, pierceClock: 18.1 });
  Object.assign(extra.weapon!, { cooldownTimer: 1.89, critClock: 0.39, pierceClock: 1.102 });
  owner.invulnTimer = 1.68;
  uiState.activeProtocolId = '';
  const sparse = capturePlayers(false);
  assert.equal(sparse[0].clocks, undefined);
  assert.equal(sparse[0].grace, 1.68);
  const frame = encodeSnapshot(captureArena(7, 2, capturePlayers(true), true));
  const rows = decodeSnapshot(frame)!.players;
  assert.deepEqual(rows[0].clocks, [1890, 390, 1102, 579, 613, 2000]);
  gun.weapon!.cooldownTimer = 0.05;
  owner.invulnTimer = 0;
  applyPlayers(rows);
  assert.equal(gun.weapon!.cooldownTimer, 0.05);
  assert.equal(owner.invulnTimer, 1.68);
  assert.equal(hitPlayer(owner, 20, 0.6, 0, 0, 0), false);
  world.remove(gun);
  world.remove(extra);
  owner.weaponSlots = [];
  applyPlayers(rows, true);
  const guns = new Map([...world.with('isWeapon')].map((e) => [e.weaponId, e.weapon!]));
  const pulse = guns.get('emp_pulse_node')!,
    strike = guns.get('saturation_strike')!;
  assert.equal(pulse.cooldownTimer, 0.579);
  assert.equal(pulse.critClock, 0.613);
  assert.equal(pulse.pierceClock, 2);
  assert.equal(strike.cooldownTimer, 1.89);
  assert.equal(strike.pierceClock, 1.102);
  rows[0].clocks = [0, 0, 0, -1, Infinity, 0];
  applyPlayers(rows, true);
  assert.equal(strike.cooldownTimer, 1.89);
  assert.equal(pulse.cooldownTimer, 0.579);
  rows[0].clocks = undefined;
  applyPlayers(rows, true);
  assert.equal(strike.cooldownTimer, 1.89);
});

test('leak damage respects shields and spends Hardlight on a lethal tick without farming charge', async () => {
  const { getExploitById } = await import('../src/core/ExploitRegistry.ts');
  for (const hz of [20, 60, 144]) {
    const { owner } = setup('pulse_repeater');
    owner.exploitSlots = [getExploitById('overclock_module')!, getExploitById('hardlight_shell')!];
    owner.health!.current = 24;
    owner.combo = 5;
    uiState.overloadCharge = 92;
    owner.invulnTimer = 1;
    drainLeak(owner, 1 / hz);
    assert.equal(owner.combo, 5);
    assert.equal(owner.health!.current, 24);
    owner.invulnTimer = 0;
    for (let i = 0; i < hz; i++) drainLeak(owner, 1 / hz);
    assert.ok(Math.abs(owner.health!.current - 12) < 1e-9);
    assert.equal(owner.combo, 0);
    assert.equal(uiState.overloadCharge, 92);
    uiState.overloadCharge = 100;
    for (let i = 0; i < hz; i++) drainLeak(owner, 1 / hz);
    assert.equal(owner.health!.current, 1);
    assert.equal(owner.invulnTimer, 2);
    assert.equal(owner.downedBy, undefined);
    assert.equal(uiState.overloadCharge, 0);
    drainLeak(owner, 1 / hz);
    assert.equal(owner.health!.current, 1);
    owner.invulnTimer = 0;
    for (let i = 0; i < hz; i++) drainLeak(owner, 1 / hz);
    assert.equal(owner.health!.current, 0);
    assert.equal(owner.downedBy, 'leak');
    clear();
  }
});

test('personal defeat causes survive the network and clear on revival, including fractional HP', () => {
  const { owner } = setup('pulse_repeater');
  uiState.isMultiplayer = uiState.isHost = true;
  owner.health!.current = 0.002;
  const alive = capturePlayers(true);
  assert.equal(alive[0].h, 0.01);
  assert.equal(alive[0].d, 0);
  hitPlayer(owner, 10, 1, 0, 0, 0, 'train');
  const frame = captureArena(1, 2, capturePlayers(true), true);
  const state = decodeSnapshot(encodeSnapshot(frame))!;
  assert.equal(state.players[0].downedBy, 'train');
  owner.downedBy = undefined;
  uiState.isHost = false;
  applyPlayers(state.players);
  assert.equal(owner.downedBy, 'train');
  applyPlayers(alive);
  assert.equal(owner.downedBy, undefined);
  frame.players[0].d = 0;
  assert.throws(() => encodeSnapshot(frame));
});
