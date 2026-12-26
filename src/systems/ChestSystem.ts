import { chestArt } from './lootArt';
/**
 * ChestSystem - Chest spawning, collection, and evolution resolution
 *
 * Chests:
 * - Spawn from elite enemy (FIREWALL) death
 * - Collect on player contact
 * - Trigger evolution scan if time >= 5 min
 * - Grant upgrades if no evolution valid
 */

import * as THREE from 'three';
import { world, type Entity } from '../core/world';
import { scanForEvolutions, selectEvolution } from '../core/EvolutionRegistry';
import { WEAPONS, canLevelUp } from '../core/WeaponRegistry';
import { syncWeapons } from '../core/loadout';
import { choosing, awardCredits } from './CombatPlayers';
import { controlsEnabled } from './InputSystem';
import { applyRandomChestRewards } from './UpgradeSystem';
import { playChestOpen } from '../core/audio';
import { recordChestOpened, recordEvolution } from '../core/ProgressManager';
import { uiState, showToast, type CacheRarity, type CacheReward } from '../core/UIState.svelte';
import { canLevelUpPassive } from '../core/PassiveRegistry';
import { haptics } from '../core/haptics';
import { dlog } from '../core/debug';
import { sendDirectEvent, broadcastGameEvent } from '../core/network';

// --- CONSTANTS ---
export const LEVEL_DURATION = 600; // 10 minutes for testing (boss at 8:00, escape at 10:00)
export const BOSS_SPAWN_TIME = 480; // 8:00
const CHEST_COLLECT_RADIUS = 1.5;
const CHEST_MAGNET_RADIUS = 4.0;
const CHEST_MAGNET_FORCE = 15.0;

// --- GAME TIME TRACKING ---
let gameTime = 0;

/**
 * Reset the in-game clock to zero for a fresh run.
 */
export function resetGameTime(time = 0, chestCooldown = 0) {
  gameTime = time;
  const remaining = Number.isFinite(chestCooldown)
    ? Math.max(0, Math.min(ELITE_CHEST_COOLDOWN, chestCooldown))
    : 0;
  lastChestDropTime = time > 0 || remaining > 0 ? time - ELITE_CHEST_COOLDOWN + remaining : -999;
}

/**
 * Return the current accumulated game time in seconds.
 *
 * @returns {number} elapsed game time in seconds
 */
export function getGameTime(): number {
  return gameTime;
}

// --- CHEST DROP GOVERNOR ---
// Standard elites (firewalls especially) spawn in packs late game; without a
// governor every kill drops a chest and the ceremony modal spams. Instead:
// at most one elite chest per cooldown window — denied drops pay credits so
// the kill still feels rewarding. Guaranteed drops (mini-bosses, vaults)
// bypass the gate but reset the clock so trash chests don't stack on top.
const ELITE_CHEST_COOLDOWN = 20; // seconds between standard-elite chests

let lastChestDropTime = -999;

export function getChestCooldown() {
  return Math.max(0, ELITE_CHEST_COOLDOWN - (gameTime - lastChestDropTime));
}

/**
 * Rarity scales with run time (fewer chests late, but better ones) and is
 * nudged by luck and corruption. Early: mostly common/uncommon. Past 6:00:
 * mostly rare with a real epic chance.
 */
export function rollChestRarity(luck = 1): CacheRarity {
  const t = gameTime;
  let epicChance: number;
  let rareChance: number;
  let uncommonChance: number;
  if (t < 180) {
    epicChance = 0.02;
    rareChance = 0.18;
    uncommonChance = 0.3;
  } else if (t < 360) {
    epicChance = 0.08;
    rareChance = 0.32;
    uncommonChance = 0.3;
  } else {
    epicChance = 0.18;
    rareChance = 0.42;
    uncommonChance = 0.25;
  }
  const bonus = (luck - 1) * 0.1 + uiState.corruption * 0.02;
  epicChance += bonus;
  rareChance += bonus;
  uncommonChance += bonus * 0.5;

  const roll = Math.random();
  if (roll < epicChance) return 'epic';
  if (roll < epicChance + rareChance) return 'rare';
  if (roll < epicChance + rareChance + uncommonChance) return 'uncommon';
  return 'common';
}

/**
 * Gated chest drop for standard elites. Returns true if a chest dropped;
 * callers should pay a small credit consolation when it returns false.
 */
export function tryDropEliteChest(scene: THREE.Scene, x: number, z: number, luck = 1): boolean {
  if (gameTime - lastChestDropTime < ELITE_CHEST_COOLDOWN) return false;
  lastChestDropTime = gameTime;
  spawnChest(scene, x, z, rollChestRarity(luck));
  return true;
}

/** Mark that a guaranteed chest (boss/vault) just dropped — resets the gate. */
export function registerGuaranteedChestDrop(): void {
  lastChestDropTime = gameTime;
}

// --- SHARED RESOURCES ---
const jackpotRing = new THREE.RingGeometry(0.6, 0.7, 32);
const evolutionRing = new THREE.RingGeometry(0.5, 2, 32);
// --- REUSABLE VECTORS ---
const _dir = new THREE.Vector3();
const collectors: Entity[] = [];
const picks = { common: 1, uncommon: 2, rare: 3, epic: 5 } as const;

// --- PUBLIC API ---

/**
 * Spawn a chest at position
 */
export function spawnChest(
  scene: THREE.Scene,
  x: number,
  z: number,
  rarity: CacheRarity = 'common',
) {
  const isEpic = rarity === 'epic';
  const mesh = chestArt(rarity);
  if (isEpic) mesh.scale.setScalar(1.25);
  mesh.position.set(x, 0.5, z);
  scene.add(mesh);

  // Jackpot glow ring under epic chests — reads as "something big" at a glance
  if (isEpic) {
    const ring = new THREE.Mesh(
      jackpotRing,
      new THREE.MeshBasicMaterial({
        color: 0xffcc00,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, 0.05, z);
    scene.add(ring);
    world.add({
      isParticle: true,
      position: new THREE.Vector3(x, 0.05, z),
      velocity: new THREE.Vector3(),
      transform: ring,
      lifeTimer: 0,
      maxLife: 2.0,
      ringGrow: 1.15,
    });
  }

  return world.add({
    isChest: true,
    chestRarity: rarity,
    position: mesh.position,
    velocity: new THREE.Vector3(0, 0, 0),
    transform: mesh,
  });
}

/**
 * Main chest system update
 */
export function ChestSystem(dt: number, scene: THREE.Scene) {
  // Track game time
  gameTime += dt;

  // Co-op: ANY alive player can open a chest — each chest homes toward and is
  // collected by whichever alive player is nearest (was: only the first player
  // entity, so clients could never open chests).
  if (!world.count('isChest')) return;
  const players = collectors;
  players.length = 0;
  for (const p of world.with('isPlayer', 'position')) {
    if (
      !p.away &&
      !p.pendingChest &&
      !p.isDiving &&
      !choosing(p) &&
      (!p.isLocalPlayer || !uiState.breach) &&
      (p.health?.current ?? 0) > 0
    )
      players.push(p);
  }
  if (players.length === 0) return;

  const chests = world.with('isChest', 'position', 'velocity', 'transform');

  for (const chest of chests) {
    let nearest: Entity = players[0];
    let nearestSq = Infinity;
    for (const p of players) {
      const dSq = chest.position.distanceToSquared(p.position);
      if (dSq < nearestSq) {
        nearestSq = dSq;
        nearest = p;
      }
    }
    const distSq = nearestSq;

    // A. COLLECTION
    if (distSq < CHEST_COLLECT_RADIUS * CHEST_COLLECT_RADIUS) {
      collectChest(chest, nearest, scene);
      players.splice(players.indexOf(nearest), 1);
      if (!players.length) break;
      continue;
    }

    // B. MAGNETISM (eased in with proximity so the pull feels organic)
    const magnetRadiusSq = CHEST_MAGNET_RADIUS * CHEST_MAGNET_RADIUS;
    if (distSq < magnetRadiusSq) {
      _dir.subVectors(nearest.position, chest.position).normalize();
      const closeness = 1 - distSq / magnetRadiusSq;
      const pull = closeness * closeness * (3 - 2 * closeness); // smoothstep
      const force = CHEST_MAGNET_FORCE * (0.3 + 0.7 * pull);
      chest.velocity.x += _dir.x * force * dt;
      chest.velocity.z += _dir.z * force * dt;
      chest.velocity.multiplyScalar(Math.pow(0.92, dt * 60));
    } else {
      chest.velocity.multiplyScalar(Math.pow(0.95, dt * 60));
    }

    // C. MOVE
    chest.position.x += chest.velocity.x * dt;
    chest.position.z += chest.velocity.z * dt;

    animateChest(chest, gameTime);
  }
}

export function animateChest(chest: Entity, time: number) {
  if (!chest.transform) return;
  chest.transform.rotation.y = Math.sin(time * 0.9 + chest.position.x) * 0.36;
  chest.transform.position.y = 0.5 + Math.sin(time * 3 + chest.position.x) * 0.08;
}

/**
 * Collect chest and resolve rewards.
 * Each player rolls their own rewards. A remote opener receives a targeted
 * event and acknowledges the chest with the next loadout update.
 */
function collectChest(chest: Entity, player: Entity, scene: THREE.Scene) {
  const rarity = chest.chestRarity ?? 'common';

  const weapons = player.weaponSlots ?? [],
    passives = player.passiveSlots ?? [];
  const maxed =
    weapons.length >= 6 &&
    weapons.every((w) => !canLevelUp(w.weaponId, w.level)) &&
    passives.filter((s) => s.passiveId !== 'scavenger_chip').length >= 6 &&
    passives.every((s) => !canLevelUpPassive(s.passiveId, s.level));
  const credits =
    maxed && !scanForEvolutions(weapons, passives, gameTime).length
      ? awardCredits(player, picks[rarity] * 10)
      : undefined;
  if (!credits) player.bonusUpgrades = (player.bonusUpgrades ?? 0) + picks[rarity];
  if (!player.isLocalPlayer) {
    // Keep the receipt until the opener acknowledges it, including on reconnect.
    if (player.connectionId) {
      player.pendingChest = { rarity, credits, n: (player.lastChest ?? 0) + 1 };
      sendDirectEvent(player.connectionId, 'chest-opened', player.pendingChest);
      broadcastGameEvent('chest-toast', {
        connectionId: player.connectionId,
        name: player.playerName || 'PLAYER',
        rarity,
      });
      showToast(`${player.playerName || 'PLAYER'} opened a ${rarity} chest`);
    }
    despawnChest(chest, scene);
    return;
  }

  playChestOpen();
  haptics.reward();
  player.lastChest = (player.lastChest ?? 0) + 1;
  openChestLocally(rarity, scene, credits);
  if (uiState.isMultiplayer && uiState.isHost) {
    broadcastGameEvent('chest-toast', {
      connectionId: player.connectionId,
      name: uiState.playerName || 'HOST',
      rarity,
    });
  }
  despawnChest(chest, scene);
}

/** The same id can arrive by reliable event and by snapshot. Retain it
 * through reconnects until the next loadout acknowledges the reward. */
export function receiveChest(data: NonNullable<Entity['pendingChest']>) {
  const me = world.with('isLocalPlayer').first;
  if (
    !me ||
    !data ||
    !Object.hasOwn(picks, data.rarity) ||
    !Number.isSafeInteger(data.n) ||
    data.n <= (me.lastChest ?? 0)
  )
    return;
  me.pendingChest = { n: data.n, rarity: data.rarity, credits: data.credits };
}
export function flushChest(scene: THREE.Scene) {
  if (!uiState.isMultiplayer || !controlsEnabled() || uiState.dive || uiState.health.current <= 0)
    return;
  const me = world.with('isLocalPlayer').first;
  if (!me?.pendingChest) return;
  const { rarity, n, credits } = me.pendingChest;
  me.pendingChest = undefined;
  if (n <= (me.lastChest ?? 0)) return;
  me.lastChest = n;
  playChestOpen();
  haptics.reward();
  openChestLocally(rarity, scene, credits);
}

// The reward has already been applied. Co-op pilots should never lose control
// or spend menu shield to dismiss a receipt. Bound only the display history,
// leaving room for the Overseer's two five-roll chests and another drop.
function showRewards(rarity: CacheRarity, rewards: CacheReward[]) {
  if (!rewards.length) return;
  if (uiState.isMultiplayer) {
    const notices = rewards.map((reward, i) => ({
      ...reward,
      rarity,
      index: i + 1,
      count: rewards.length,
    }));
    uiState.cacheFeed = [...uiState.cacheFeed, ...notices].slice(-15);
    return;
  }
  uiState.chestRewards = rewards;
  uiState.chestRarity = rarity;
  uiState.showChestCeremony = true;
}

/** Resolve a chest's rewards on the opener's machine. */
export function openChestLocally(rarity: CacheRarity, scene?: THREE.Scene, credits?: number) {
  const player = world.with(
    'isLocalPlayer',
    'position',
    'weaponSlots',
    'passiveSlots',
    'stats',
  ).first;
  if (!player) return;

  recordChestOpened();
  if (credits && Number.isSafeInteger(credits) && credits > 0) {
    showRewards(rarity, [{ name: 'CREDITS', detail: '+' + credits, icon: 'coin' }]);
    return;
  }

  // 1. EVOLUTION SCAN (only if time >= threshold). Clients use the synced
  // uiState.gameTime (their local ChestSystem clock never ticks).
  const timeNow = uiState.isMultiplayer && !uiState.isHost ? uiState.gameTime : gameTime;
  const candidates = scanForEvolutions(
    player.weaponSlots || [],
    player.passiveSlots || [],
    timeNow,
  );

  if (candidates.length > 0 && scene) {
    const selected = selectEvolution(candidates);
    if (selected) {
      performEvolution(player, selected.weaponSlotIndex, selected.evolution.evolvedWeaponId, scene);
      recordEvolution();
      uiState.weaponSlots = [...(player.weaponSlots ?? [])];
      showRewards(rarity, [
        { name: WEAPONS[selected.evolution.evolvedWeaponId].name, detail: 'EVOLVED', icon: '✦' },
      ]);
      return;
    }
  }

  showRewards(rarity, applyRandomChestRewards(picks[rarity]));
}

/**
 * Transform weapon into evolved form
 */
function performEvolution(
  player: Entity,
  weaponSlotIndex: number,
  evolvedWeaponId: string,
  scene: THREE.Scene,
) {
  const slots = player.weaponSlots;
  if (!slots || weaponSlotIndex >= slots.length) return;

  const oldWeaponId = slots[weaponSlotIndex].weaponId;
  const evolvedDef = WEAPONS[evolvedWeaponId];
  if (!evolvedDef) return;

  // Update slot to evolved weapon (level 1, since evolved weapons don't level)
  slots[weaponSlotIndex] = {
    weaponId: evolvedWeaponId,
    level: 1,
  };

  syncWeapons(player);

  dlog(`[Evolution] ${oldWeaponId} → ${evolvedWeaponId}`);

  // Spawn evolution VFX
  spawnEvolutionVFX(player.position, scene);
}

/**
 * Spawn evolution visual effect
 */
function spawnEvolutionVFX(pos: THREE.Vector3, scene: THREE.Scene) {
  const geo = evolutionRing;
  const mat = new THREE.MeshBasicMaterial({
    color: 0xffff00,
    transparent: true,
    opacity: 0.8,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.copy(pos);
  mesh.position.y = 0.5;
  scene.add(mesh);

  world.add({
    isParticle: true,
    position: pos.clone(),
    velocity: new THREE.Vector3(0, 0, 0),
    transform: mesh,
    lifeTimer: 0,
    maxLife: 0.6,
    ringGrow: 2.5, // expand outward as it fades (handled by ParticleSystem)
  });
}

/**
 * Remove chest from world
 */
function despawnChest(chest: Entity, scene: THREE.Scene) {
  if (chest.transform) scene.remove(chest.transform);
  world.remove(chest);
}
