/** One isolated ECS run. Launch through run.ts for the comparison matrix. */
import assert from 'node:assert/strict';
import { installOfflineModules, isolateCosmetics, randomStream } from './headless.ts';
import type { Profile } from './pilot.ts';

const options: Profile = JSON.parse(process.argv[2]);
const { seed, style, hz, seconds, curve, finaleLevel, fighter } = options;
const dt = 1 / hz;
let clock = 0;
Object.assign(globalThis, {
  $state: <T>(initial: T) => initial,
  fetch: () => {
    throw new Error('The balance simulation must stay offline');
  },
});
Object.defineProperty(performance, 'now', { value: () => clock * 1000 });
Math.random = randomStream(seed ^ 0x57a6dc4e);

installOfflineModules(curve);
const graphics = isolateCosmetics();

const { PerspectiveCamera, Scene } = await import('three');
const { makePilot } = await import('./pilot.ts');
const { EnemySystem } = await import('../../src/systems/EnemySystem.ts');
const { world } = await import('../../src/core/world.ts');
const { ARENAS, setCurrentLevel } = await import('../../src/core/LevelData.ts');
const { uiState } = await import('../../src/core/UIState.svelte.ts');
const { getBufferedXP, MAX_ACTIVE_XP } = await import('../../src/core/XPManager.ts');
const { spawnPlayer, initializePlayerForRun } = await import('../../src/core/factories.ts');
const { getCharacter } = await import('../../src/core/CharacterRegistry.ts');
const { getDefaultStats } = await import('../../src/core/PlayerStats.ts');
const { selectProtocol } = await import('../../src/core/ProtocolRegistry.ts');
const { setGameState } = await import('../../src/core/GameState.ts');
const { refreshPartyDifficulty } = await import('../../src/core/difficulty.ts');
const { selectUpgrade, flushDeferredLevelUps } = await import('../../src/systems/UpgradeSystem.ts');
const { AimSystem } = await import('../../src/systems/AimSystem.ts');
const { PlayerControlSystem } = await import('../../src/systems/PlayerControlSystem.ts');
const { prepareCombatFrame, activateOverload } = await import('../../src/systems/CombatPlayers.ts');
const { EnemyAbilitySystem } = await import('../../src/systems/EnemyAbilitySystem.ts');
const { TimelineSpawnerSystem, resumeTimeline } =
  await import('../../src/systems/TimelineSpawner.ts');
const { WeaponSystem } = await import('../../src/systems/WeaponSystem.ts');
const { OrbitalSystem } = await import('../../src/systems/OrbitalSystem.ts');
const { PhysicsSystem } = await import('../../src/systems/PhysicsSystem.ts');
const { CollisionSystem } = await import('../../src/systems/CollisionSystem.ts');
const { LifecycleSystem } = await import('../../src/systems/LifecycleSystem.ts');
const { LootSystem, awardXP } = await import('../../src/systems/LootSystem.ts');
const { PassiveEffectsSystem } = await import('../../src/systems/PassiveEffectsSystem.ts');
const { OverloadSystem } = await import('../../src/systems/OverloadSystem.ts');
const { AnomalySystem } = await import('../../src/systems/AnomalySystem.ts');
const { ShrineSystem } = await import('../../src/systems/ShrineSystem.ts');
const { DestructibleSystem } = await import('../../src/systems/DestructibleSystem.ts');
const { PickupSystem } = await import('../../src/systems/PickupSystem.ts');
const { MapEventSystem, captureMapEvents } = await import('../../src/systems/MapEventSystem.ts');
const { UplinkSystem } = await import('../../src/systems/UplinkSystem.ts');
const { ChestSystem, getGameTime, resetGameTime, BOSS_SPAWN_TIME, LEVEL_DURATION } =
  await import('../../src/systems/ChestSystem.ts');
const { FinaleBossSystem } = await import('../../src/systems/FinaleBoss.ts');
const { CameraSystem } = await import('../../src/systems/CameraSystem.ts');
const { UISystem } = await import('../../src/systems/UISystem.ts');
graphics.deregister();

const scene = new Scene();
const camera = new PerspectiveCamera(35, 1440 / 900, 1, 360);
setCurrentLevel(ARENAS[options.arena]);
Object.assign(uiState, {
  arenaId: options.arena,
  gameState: 'PLAYING',
  isMultiplayer: false,
  selectedCharacter: fighter,
  corruption: 0,
  permanentUpgrades: {},
});
setGameState('PLAYING');
const player = spawnPlayer(scene);
// Start gameplay randomness at the same point for every fighter. Protocols,
// waves, drops, critical hits and drafts still use their real random calls.
Math.random = randomStream(seed);
initializePlayerForRun(scene);
// Check the actual runtime weapon as well as the loadout. spawnPlayer equips
// a temporary repeater until the normal menu-to-play initializer replaces it.
const character = getCharacter(fighter);
const starter = character.starterWeaponId;
const startingHealth = player.health!.max;
const startingStats = { ...player.stats! };
const expectedStats = getDefaultStats();
character.applyStats(expectedStats);
assert.equal(character.id, fighter);
assert.equal(player.character, fighter);
assert.equal(startingHealth, character.baseHp + expectedStats.maxHealth);
assert.deepEqual(startingStats, expectedStats);
assert.deepEqual(player.weaponSlots, [{ weaponId: starter, level: 1 }]);
assert.deepEqual(
  [...world.with('isWeapon', 'ownerId')]
    .filter((w) => w.ownerId === player.id)
    .map((w) => w.weaponId),
  [starter],
);
const pilot = makePilot(player, style, seed, captureMapEvents);
const protocol = pilot.protocol(uiState.protocolChoices);
selectProtocol(protocol);
const startingXp = player.xpMax!;
const recordedChoices: string[] = [];
let opened = 0;
function chooseUpgrades() {
  while (uiState.showUpgrade) {
    const chosen = pilot.choose(uiState.upgradeChoices);
    recordedChoices.push(chosen.id);
    selectUpgrade(chosen);
  }
  if (uiState.showChestCeremony) {
    // ChestSystem has already applied the roll before opening the dialog.
    opened++;
    uiState.showChestCeremony = false;
  }
}

const start = finaleLevel ? BOSS_SPAWN_TIME : 0;
if (finaleLevel) {
  // A separate fixture for evaluating boss damage when typical runs die
  // earlier. Every item must be rolled through the ordinary upgrade offers.
  for (let i = 1; i < finaleLevel; i++) {
    awardXP(player, player.xpMax!);
    chooseUpgrades();
  }
  if (player.level !== finaleLevel)
    throw new Error('Finale fixture cannot reproduce requested build');
  player.overcharge = uiState.overloadCharge = 0;
  resetGameTime(start);
  resumeTimeline(start);
  uiState.gameTime = start;
}
const sample = () => ({
  t: +clock.toFixed(2),
  hp: +player.health!.current.toFixed(1),
  lv: player.level,
  xp: player.xp,
  target: player.xpMax,
  kills: player.kills,
  mobs: world.count('isEnemy'),
  bank: getBufferedXP(),
  shards: world.count('isXP'),
  boss: world.with('isBoss').first?.health?.current ?? null,
});
const checkpoints: ReturnType<typeof sample>[] = [];
const levelTimes: number[] = [];
let lastLevel = player.level!;
let firstHit: number | null = null,
  firstKill: number | null = null,
  firstXP: number | null = null;
let maxEnemies = 0,
  lostHP = 0,
  restoredHP = 0,
  overloads = 0,
  destroyed = false,
  bossDamage: number | null = null;
let bossStalledSeconds = 0;
let bossX = NaN,
  bossZ = NaN,
  bossClosest = Infinity;
let maxBurst = 0,
  maxBank = 0,
  cappedSeconds = 0,
  longestXpGap = 0;
let lastPickup = 0;
let lastXP = player.xp;
const limit = Math.min(LEVEL_DURATION - start, seconds);
for (let step = 1; step <= Math.ceil(limit * hz) + 1; step++) {
  clock = step / hz;
  flushDeferredLevelUps();
  chooseUpgrades();
  const oldHP = player.health!.current;
  pilot.move((step - 1) / hz);
  if (style !== 'idle' && uiState.overloadCharge >= 100 && activateOverload(player)) overloads++;
  AimSystem();
  PlayerControlSystem(dt);
  prepareCombatFrame(dt);
  refreshPartyDifficulty();
  EnemySystem(dt, scene);
  EnemyAbilitySystem(dt, scene);
  TimelineSpawnerSystem(dt, scene);
  WeaponSystem(dt, scene);
  OrbitalSystem(dt);
  PhysicsSystem(dt);
  CollisionSystem(scene, dt);
  LifecycleSystem(dt);
  LootSystem(dt, scene);
  PassiveEffectsSystem(dt);
  OverloadSystem(dt, scene);
  AnomalySystem(dt, scene);
  ShrineSystem(dt, scene);
  DestructibleSystem(dt, scene);
  PickupSystem(scene);
  MapEventSystem(dt, scene);
  UplinkSystem(dt, scene);
  ChestSystem(dt, scene);
  // Keep a reference through despawn, including a last-shot boss kill.
  const before = world.with('isBoss').first;
  FinaleBossSystem(dt, scene);
  const boss = before ?? world.with('isBoss').first;
  if (boss?.health) {
    destroyed = boss.health.current <= 0;
    bossDamage = +(boss.health.max - Math.max(0, boss.health.current)).toFixed(1);
    const { x, z } = boss.position;
    const distance = Math.hypot(x - player.position.x, z - player.position.z);
    bossClosest = Math.min(bossClosest, distance);
    if (step % hz === 0) {
      if (distance > 4 && Math.hypot(x - bossX, z - bossZ) < 0.1) bossStalledSeconds++;
      bossX = x;
      bossZ = z;
    }
  }
  player.transform!.position.copy(player.position);
  CameraSystem(dt, camera);
  UISystem();
  maxEnemies = Math.max(maxEnemies, world.count('isEnemy'));
  if (player.kills) firstKill ??= +clock.toFixed(2);
  if (player.health!.current < oldHP) {
    firstHit ??= +clock.toFixed(2);
    lostHP += oldHP - player.health!.current;
  } else {
    restoredHP += player.health!.current - oldHP;
  }
  // A full shard pool can hide a backlog, followed by a burst of queued offers.
  if (world.count('isXP') >= MAX_ACTIVE_XP) cappedSeconds += dt;
  maxBank = Math.max(maxBank, getBufferedXP());
  maxBurst = Math.max(maxBurst, player.level! - lastLevel);
  if (firstXP !== null) longestXpGap = Math.max(longestXpGap, clock - lastPickup);
  if (player.xp !== lastXP || player.level! > lastLevel) {
    firstXP ??= +clock.toFixed(2);
    lastPickup = clock;
    lastXP = player.xp;
  }
  while (lastLevel < player.level!) {
    levelTimes.push(+clock.toFixed(2));
    lastLevel++;
  }
  if (step % hz === 0 && (clock % 60 === 0 || [5, 10, 15, 20, 30, 45, 90].includes(clock)))
    checkpoints.push(sample());
  if (player.health!.current <= 0 || uiState.showVictoryChoice || uiState.isGameOver) break;
  if (clock >= limit && (start + limit < LEVEL_DURATION || getGameTime() >= LEVEL_DURATION)) break;
  chooseUpgrades();
}
const outcome =
  player.health!.current <= 0
    ? 'death'
    : uiState.showVictoryChoice || uiState.isVictory
      ? 'win'
      : 'limit';
const result = {
  ...options,
  starter,
  startingHealth,
  startingStats,
  protocol,
  startingXp,
  outcome,
  victory: outcome === 'win' ? (destroyed ? 'destroyed' : 'survived') : null,
  ...sample(),
  firstHit,
  firstKill,
  firstXP,
  lostHP: +lostHP.toFixed(1),
  restoredHP: +restoredHP.toFixed(1),
  overloads,
  opened,
  maxEnemies,
  maxBank,
  maxBurst,
  cappedSeconds: +cappedSeconds.toFixed(2),
  longestXpGap: +longestXpGap.toFixed(2),
  bossDamage,
  bossStalledSeconds,
  bossClosest: Number.isFinite(bossClosest) ? +bossClosest.toFixed(2) : null,
  levelTimes,
  recordedChoices,
  // Maxed builds automatically spend a level on healing. A final-frame
  // choice can also still be on screen at the requested time limit.
  automaticChoices: (player.spentUpgrades ?? 0) - recordedChoices.length,
  pendingChoices: player.level! - 1 - (player.spentUpgrades ?? 0),
  checkpoints,
};
export type RoundResult = typeof result;
process.stdout.write(JSON.stringify(result) + '\n', () => process.exit(0));
