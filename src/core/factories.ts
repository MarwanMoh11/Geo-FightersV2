import { MENU_SHIELD } from '../systems/pilotTimers';
import * as THREE from 'three';
import { applyCharacterModel } from './playerRig';
import { world, type Entity } from './world';
import { EnemyType } from './enemyTypes';
import { getDefaultStats } from './PlayerStats';
import { getCharacter } from './CharacterRegistry';
import { offerProtocolChoice, selectProtocol } from './ProtocolRegistry';
import { getDailyConfig } from './DailyManager';
import { createWeapon } from './loadout';
import { applyMaxMode } from './maxMode';
import { getTierForValue, bankXP, MAX_ACTIVE_XP, xpToAdvance } from './XPManager';
import { uiState, announce } from './UIState.svelte';
import { createCustomProjectileMesh } from './projectileVisuals';
import { corruptionHp, corruptionSpeed } from './corruption';
import { partyHpMultiplier } from './difficulty';
import { getCurrentLevel as getLevelConfig } from './LevelData';
import { TEST_MODE } from './debug';

// --- SHARED RESOURCES & GEOMETRY POOL ---
const shadowGeo = new THREE.CircleGeometry(0.4, 16);
const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.4 });

// --- ENEMY DEFINITIONS (Restored) ---
export { EnemyType };

type EnemyStats = { hp: number; speed: number; size: number; color: number; xp: number };

// Phase 1.97 (VS horde): fodder approaches faster and pays less XP — the
// quota system multiplies kill volume, so per-kill XP drops to keep the
// level-up cadence at the VS rhythm (~every 20-40s) instead of modal spam.
const ENEMY_STATS: Record<EnemyType, EnemyStats> = {
  // Standard enemies
  // P1.98 measured: at speed 1.7/1.1 the horde NEVER touched a kiting player
  // (harness: minHp 100 through a 215-enemy wave). VS fodder runs at roughly
  // measured band: 2.4/1.9 killed the kite bot in 6s, 1.7/1.1 never touched
  // it — 2.1/1.6 is the goldilocks bisection (see PHASE doc).
  [EnemyType.GLITCH]: { hp: 6, speed: 1.8, size: 1.2, color: 0xffffff, xp: 3 },
  [EnemyType.VIRUS]: { hp: 3, speed: 2.5, size: 0.9, color: 0xffffff, xp: 1 },
  [EnemyType.FIREWALL]: { hp: 80, speed: 0.6, size: 2.2, color: 0xffffff, xp: 14 },
  [EnemyType.SPITTER]: { hp: 10, speed: 1.4, size: 0.9, color: 0xffffff, xp: 4 },
  [EnemyType.STALKER]: { hp: 14, speed: 1.5, size: 1.0, color: 0xffffff, xp: 5 },
  // Elite enemies
  [EnemyType.ENFORCER]: { hp: 120, speed: 0.7, size: 2.0, color: 0xffffff, xp: 25 },
  [EnemyType.COLOSSUS]: { hp: 300, speed: 0.35, size: 3.5, color: 0xffffff, xp: 50 },
  [EnemyType.WARDEN]: { hp: 70, speed: 1.7, size: 1.8, color: 0xffffff, xp: 20 },
  [EnemyType.WEAVER]: { hp: 180, speed: 0.6, size: 2.2, color: 0xffffff, xp: 40 },
  // Mini-bosses
  [EnemyType.HYDRA]: { hp: 500, speed: 0.45, size: 4.0, color: 0xffffff, xp: 90 },
  [EnemyType.OVERSEER]: { hp: 1200, speed: 0.28, size: 5.5, color: 0xffffff, xp: 180 },
};
export function spawnPlayer(
  scene: THREE.Scene,
  isLocal: boolean = true,
  connectionId: string = 'local',
  startX: number = 0,
  startZ: number = 0,
) {
  const playerGroup = new THREE.Group();
  playerGroup.position.set(startX, 0.5, startZ); // Floating at height 0.5
  scene.add(playerGroup);

  // Build the character-specific rig (Phase 1.75: every fighter has its own model).
  // Remote players start as CYPHER; applyCharacterModel swaps them on lobby sync.
  const characterId = isLocal ? uiState.selectedCharacter || 'cypher' : 'cypher';
  applyCharacterModel(playerGroup, characterId);

  const shadow = new THREE.Mesh(shadowGeo, shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -0.45; // Match ground plane relative to group offset
  shadow.name = 'shadow';
  playerGroup.add(shadow);

  // 1. CREATE PLAYER with VS-style inventory
  const player = world.add({
    isPlayer: true,
    // Only PRESENT when true. The ECS treats a component as present when it is
    // `!== undefined`, so `isLocalPlayer: false` put every remote player into
    // the isLocalPlayer index — and InputSystem, which iterates
    // world.with('input','isLocalPlayer'), then stamped the local player's
    // input onto every remote mirror. They all derived the same velocity and
    // therefore faced the same direction: the "players share one rotation" bug.
    ...(isLocal ? { isLocalPlayer: true } : {}),
    connectionId: connectionId,
    position: new THREE.Vector3(startX, 0.5, startZ),
    velocity: new THREE.Vector3(0, 0, 0),
    input: { x: 0, y: 0, isShooting: false },
    aimTarget: new THREE.Vector3(),
    transform: playerGroup,

    level: 1,
    xp: 0,
    xpMax: xpToAdvance(1),
    score: 0,
    health: { current: 100, max: 100 },

    // VS-style inventory
    weaponSlots: [{ weaponId: 'pulse_repeater', level: 1 }],
    passiveSlots: [],
    stats: getDefaultStats(),
    exploitSlots: [null, null, null],
  });

  if (isLocal) createWeapon(player, 'pulse_repeater');
  return player;
}

export { buildPlayerRig, applyCharacterModel } from './playerRig';

/**
 * Initialize (or reset) the player and their starting stats/weapons at the start of a run.
 */
export function initializePlayerForRun(scene: THREE.Scene) {
  const player = world.with('isLocalPlayer', 'transform', 'health').first;
  if (!player) return;

  const characterId = uiState.selectedCharacter;
  const baseStats = getDefaultStats(); // Includes permanent upgrades bought from Shop

  // Initialize active run-specific states
  uiState.runRerolls = uiState.permanentUpgrades.rerolls || 0;
  uiState.runBanishes = uiState.permanentUpgrades.banishes || 0;
  uiState.runSkips = uiState.permanentUpgrades.skips || 0;
  uiState.bannedUpgradeIds = [];
  uiState.overloadCharge = 0;
  uiState.overloadActive = false;
  uiState.overloadTimer = 0;
  uiState.endlessMode = false;
  uiState.showVictoryChoice = false;
  uiState.unlocksThisRun = [];
  uiState.combo = 0;
  uiState.bestCombo = 0;
  uiState.activeProtocolId = '';

  // 1. Reset the player and model to the spawn pose.
  player.position.set(0, 0.5, 0);
  if (player.transform) {
    player.transform.position.copy(player.position);
    player.transform.rotation.set(0, 0, 0);
  }

  // 2. Clear Existing Weapons Owned by This Player
  const oldWeapons = Array.from(world.with('isWeapon', 'ownerId'));
  for (const w of oldWeapons) {
    if (w.ownerId === player.id) {
      world.remove(w);
    }
  }

  // 3. Clear Existing Orbitals Owned by This Player
  const oldOrbitals = Array.from(world.with('isOrbital', 'orbitalData'));
  for (const orb of oldOrbitals) {
    if (orb.orbitalData?.ownerId === player.id) {
      if (orb.transform) scene.remove(orb.transform);
      world.remove(orb);
    }
  }

  // 4. Character Configurations (data-driven — see CharacterRegistry)
  const character = getCharacter(characterId);
  const starterWeaponId = character.starterWeaponId;
  const charStats = { ...baseStats };
  const baseHp = character.baseHp;
  character.applyStats(charStats);

  const finalMaxHp = baseHp + baseStats.maxHealth;
  if (player.health) {
    player.health.max = finalMaxHp;
    player.health.current = finalMaxHp;
  }

  player.level = 1;
  player.xp = 0;
  player.xpMax = xpToAdvance(1);
  player.score = 0;
  player.kills = player.combo = player.bestCombo = player.chainRemaining = 0;
  player.menuShield = uiState.menuShield = MENU_SHIELD;
  player.reviveProgress = 0;
  player.velocity.set(0, 0, 0);
  player.knockback?.set(0, 0, 0);
  player.character = characterId;
  player.invulnTimer = 0;
  player.downedBy = undefined;
  player.isInvulnerable = false;
  player.isDiving = false;
  player.isUpgrading = false;
  player.downAnnounced = false;
  player.keysHeld = 0;
  player.hasBreached = false;
  player.spentUpgrades =
    player.healthRecharges =
    player.bonusUpgrades =
    player.rootkitBudget =
    player.lastChest =
      0;
  player.pendingChest = player.loadoutKey = undefined;
  player.scavengerEarned = false;
  player.xpCarry = player.creditCarry = player.nextChipHeal = 0;
  player.terminalId = player.breachShield = player.breachPhase = undefined;
  player.fireTimer = player.armorTimer = player.speedTimer = 0;
  player.netX = player.netZ = player.netAt = undefined;
  player.magnetTimer = player.aftershockTimer = 0;
  player.away = false;
  player.runDamage = player.runCredits = player.overcharge = player.ultimateTime = 0;
  player.ultimateEffect = '';
  player.ultimateStarted = player.ultimateEcho = false;
  player.ultimateRequestUntil = player.aftershockTimer = 0;
  player.protocolId = '';
  player.hitFlashTimer = player.recoilTimer = player.levelUpFxTimer = 0;
  player.exploitSlots = [null, null, null];
  uiState.exploitSlots = [null, null, null];
  uiState.weaponReadiness = [];
  uiState.creditsCollected = 0;
  player.stats = charStats;

  player.weaponSlots = [{ weaponId: starterWeaponId, level: 1 }];
  player.passiveSlots = [];

  // Map splash: tell the player where they just dropped in
  if (!uiState.isMultiplayer) announce(getLevelConfig().name);

  // Rebuild the character-specific model (tears down the previous rig cleanly)
  if (player.transform) {
    applyCharacterModel(player.transform, characterId);
  }

  // Sync Svelte uiState
  uiState.health = { current: finalMaxHp, max: finalMaxHp };
  uiState.level = 1;
  uiState.xp = 0;
  uiState.xpMax = xpToAdvance(1);
  uiState.score = 0;
  uiState.kills = 0;
  uiState.creditsCollected = 0;
  uiState.weaponSlots = player.weaponSlots;
  uiState.passiveSlots = player.passiveSlots;

  createWeapon(player, starterWeaponId);

  // ?max stress-test: replace the single starter weapon with every weapon at
  // max level and make the player invincible.
  if (!uiState.isMultiplayer) applyMaxMode(scene);

  // ?test mode: free spawning sandbox with invulnerability and gimped weapon
  if (TEST_MODE && !uiState.isMultiplayer) {
    if (player.health) {
      player.health.max = 999999;
      player.health.current = 999999;
    }
    player.invulnTimer = 9999;
    player.xp = 999999;
    player.xpMax = 999999;
    uiState.xp = 999999;
    uiState.xpMax = 999999;
    uiState.health = { current: 999999, max: 999999 };
    for (const w of world.with('isWeapon', 'weapon')) {
      if (w.ownerId === player.id && w.weapon) w.weapon.damage = 1;
    }
  }

  // Data protocol: daily runs force the seeded protocol; everything else gets
  // a pick-1-of-3 modal. In co-op EACH player now picks their own protocol —
  // the MP loop never pauses on modals, so the world keeps simulating, and the
  // choice reaches the host through the regular stats sync.
  // Must run after stats/health are initialized — protocols modify both.
  if (!uiState.isMultiplayer && uiState.isDailyRun) {
    selectProtocol(getDailyConfig().protocolId);
  } else {
    offerProtocolChoice();
  }
}

// Elite/miniboss arrivals get a spawn portal ring (trash already has the
// scale-pop; portals for every spawn would churn meshes at horde rates).
const ELITE_PORTAL_COLORS: Partial<Record<EnemyType, number>> = {
  [EnemyType.ENFORCER]: 0x00ffcc,
  [EnemyType.COLOSSUS]: 0xffaa00,
  [EnemyType.WARDEN]: 0xff00cc,
  [EnemyType.WEAVER]: 0x66ffaa,
  [EnemyType.HYDRA]: 0xff2244,
  [EnemyType.OVERSEER]: 0xaa44ff,
};
const portalGeo = new THREE.RingGeometry(0.18, 0.2, 24);

function spawnPortalFx(scene: THREE.Scene, x: number, z: number, type: EnemyType, size: number) {
  const color = ELITE_PORTAL_COLORS[type];
  if (color === undefined) return;
  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.8,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(portalGeo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, 0.08, z);
  scene.add(mesh);
  world.add({
    isParticle: true,
    position: new THREE.Vector3(x, 0.08, z),
    velocity: new THREE.Vector3(),
    transform: mesh,
    lifeTimer: 0,
    maxLife: 0.6,
    ringGrow: (size * 0.9) / 0.2 - 1, // expand to roughly the enemy's footprint
  });
}

export function spawnEnemyProjectile(
  scene: THREE.Scene,
  x: number,
  z: number,
  vx: number,
  vz: number,
  damage: number,
  color: number,
): Entity | undefined {
  const len = Math.hypot(vx, vz);
  const dir = len > 1e-6 ? new THREE.Vector3(vx / len, 0, vz / len) : new THREE.Vector3(0, 0, 1);

  const mesh = createCustomProjectileMesh('smart_rail_needles', color, 0.15, 0.8, dir);
  mesh.position.set(x, 0.5, z);
  scene.add(mesh);

  const proj = world.add({
    isProjectile: true,
    isEnemyProjectile: true,
    weaponId: 'smart_rail_needles',
    position: mesh.position,
    velocity: new THREE.Vector3(vx, 0, vz),
    lifeTimer: 0,
    maxLife: 2.5,
    transform: mesh,
    damage,
    color,
    projectile: {
      pierce: 1,
      explodeRadius: 0,
      knockback: 6,
      hitList: [],
    },
  });

  // CollisionSystem sweeps these directly. PhysicsSystem owns their movement.
  return proj;
}

const ENEMY_ABILITIES: Partial<Record<EnemyType, { kind: string; arc?: number }>> = {
  [EnemyType.HYDRA]: { kind: 'ranged' },
  [EnemyType.OVERSEER]: { kind: 'ranged' },
  [EnemyType.WARDEN]: { kind: 'phase' },
  [EnemyType.COLOSSUS]: { kind: 'trash' },
  [EnemyType.ENFORCER]: { kind: 'shield', arc: Math.PI * 0.6 },
  [EnemyType.SPITTER]: { kind: 'ranged' },
  [EnemyType.STALKER]: { kind: 'dash' },
  [EnemyType.WEAVER]: { kind: 'shield' },
};

export function spawnEnemy(
  _scene: THREE.Scene,
  x: number,
  z: number,
  type: EnemyType = EnemyType.GLITCH,
  hpMult: number = 1,
  speedMult: number = 1,
  mirror = false,
  wavePower = hpMult,
  isICE = false,
) {
  const stats = ENEMY_STATS[type];

  const corr = uiState.corruption;
  const maxHp = mirror
    ? stats.hp
    : Math.max(1, Math.round(stats.hp * hpMult * corruptionHp(corr) * partyHpMultiplier()));
  const moveSpeed = stats.speed * corruptionSpeed(corr) * speedMult;

  if (!mirror && !isICE) spawnPortalFx(_scene, x, z, type, stats.size);

  const ability = ENEMY_ABILITIES[type];

  const enemy = world.add({
    isEnemy: true,
    ...(isICE ? { isICE: true } : {}),
    enemyType: type,
    position: new THREE.Vector3(x, 0, z),
    velocity: new THREE.Vector3(0, 0, 0),
    health: { current: maxHp, max: maxHp },
    moveSpeed,
    size: stats.size,
    rotationY: 0,
    wavePower,
    aimTarget: new THREE.Vector3(),
    xpValue: stats.xp,
    baseColor: stats.color,
    spawnAnimTimer: 0.35,
    ...(ability
      ? {
          abilityKind: ability.kind,
          abilityTimer: 0,
          shieldArc: ability.arc,
          dashState: 'idle' as const,
          phased: false,
        }
      : {}),
  });
  return enemy;
}

export function spawnXP(_scene: THREE.Scene, x: number, z: number, value: number, mirror = false) {
  // Check XP cap - bank instead of spawning if at limit
  const activeXPCount = world.count('isXP');
  if (!mirror && activeXPCount >= MAX_ACTIVE_XP) {
    bankXP(value);
    return;
  }

  // Get tier based on value
  const tier = getTierForValue(value);

  // Small random eject velocity
  const angle = Math.random() * Math.PI * 2;
  const force = 1.5;
  const velocity = new THREE.Vector3(Math.cos(angle) * force, 3.0, Math.sin(angle) * force);

  return world.add({
    isXP: true,
    position: new THREE.Vector3(x, 0.5, z),
    velocity: velocity,
    xpValue: value,
    size: tier.size,
    rotationX: Math.random() * Math.PI,
    rotationY: Math.random() * Math.PI,
    particleColor: tier.color,
  });
}
