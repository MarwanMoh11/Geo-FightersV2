/**
 * UpgradeSystem - VS-Style Level-Up with Weapon/Passive Selection
 *
 * Features:
 * - Weighted random selection from available upgrades
 * - Weapon leveling (max level 8)
 * - Passive item leveling (max level 5)
 * - Slot limits (6 weapons, 6 passives)
 * - Filters out maxed items from pool
 */

import { createWeapon, recalculateStats, syncWeapons } from '../core/loadout';
import { setMusicDucked } from '../core/audio';
import { isWeaponUnlocked } from '../core/ProgressManager';
import { world } from '../core/world';
import type { Entity, WeaponSlot, PassiveSlot } from '../core/world';
import { WEAPONS, weaponUpgradeText, canLevelUp, getBaseWeapons } from '../core/WeaponRegistry';
import { PASSIVES, canLevelUpPassive, getAllPassives, passiveRank } from '../core/PassiveRegistry';
import { assistedChoice } from '../core/upgradeAssist';
import { getUpgradeAssist } from '../core/SettingsManager';
import { uiState, showToast } from '../core/UIState.svelte.ts';
import { getWeaponIcon, getPassiveIcon } from '../ui/icons';
import { dlog } from '../core/debug';
import { haptics } from '../core/haptics';

// --- CONSTANTS ---
const MAX_WEAPON_SLOTS = 6;
const MAX_PASSIVE_SLOTS = 6;
const UPGRADE_CHOICES = 3;

// --- UPGRADE TYPES ---
export type UpgradeType =
  | 'weapon_new'
  | 'weapon_level'
  | 'passive_new'
  | 'passive_level'
  | 'health';

export interface UpgradeOption {
  type: UpgradeType;
  id: string;
  name: string;
  description: string;
  currentLevel?: number;
  nextLevel?: number;
  weight: number;
  // Presentation (consumed by UpgradeModal)
  icon?: string;
  rarity?: 'common' | 'uncommon' | 'rare' | 'epic';
}

export let isGamePaused = false;
let pendingUpgradesCount = 0;

/** Clear upgrade-modal state for a no-reload restart (dying mid-choice etc). */
export function resetUpgradeState(): void {
  isGamePaused = false;
  pendingUpgradesCount = 0;
  deferredLevels = 0;
  setMusicDucked(false);
  uiState.showUpgrade = false;
  uiState.upgradeChoices = [];
}

// Dialogs are mutually exclusive. A level earned during a mission, chest
// reveal, protocol pick or recovery stays owed until the pilot can choose.
let deferredLevels = 0;
function choiceBlocked() {
  return !!(
    uiState.breach ||
    uiState.dive ||
    uiState.showChestCeremony ||
    uiState.showProtocolChoice ||
    uiState.showOnboarding ||
    uiState.showVictoryChoice ||
    uiState.showSecondChance ||
    uiState.exploitTutorial ||
    uiState.networkRecovery ||
    uiState.gameState !== 'PLAYING' ||
    uiState.health.current <= 0
  );
}

export function restoreChoices(level: number, spent: number) {
  resetUpgradeState();
  deferredLevels = Math.min(100, Math.max(0, level - 1 - spent));
}

export function flushDeferredLevelUps() {
  if (!deferredLevels || choiceBlocked()) return;
  const n = deferredLevels;
  deferredLevels = 0;
  for (let i = 0; i < n; i++) triggerLevelUp();
}

/** Balance harness (?debug only): grant a weapon directly, no modal. */
export function debugGrantWeapon(weaponId: string): void {
  const player = world.with('isLocalPlayer', 'weaponSlots').first;
  if (!player || !WEAPONS[weaponId]) return;
  if ((player.weaponSlots || []).some((s) => s.weaponId === weaponId)) return;
  addNewWeapon(player, weaponId);
  uiState.weaponSlots = [...(player.weaponSlots || [])];
}

/** ARMORY breach reward: +1 level to a random owned, non-maxed weapon. */
export function upgradeRandomOwnedWeapon(): string | null {
  const player = world.with('isLocalPlayer', 'weaponSlots').first;
  if (!player) return null;
  const candidates = (player.weaponSlots || []).filter((s) => canLevelUp(s.weaponId, s.level));
  if (!candidates.length) return null;
  const pick = candidates[Math.floor(Math.random() * candidates.length)];
  levelUpWeapon(player, pick.weaponId);
  uiState.weaponSlots = [...(player.weaponSlots || [])];
  return WEAPONS[pick.weaponId]?.name ?? pick.weaponId;
}

// --- PUBLIC API ---
/**
 * Trigger a level-up for the local player, opening the upgrade modal if choices
 * are available or auto-picking if only health is left.
 */
export function triggerLevelUp() {
  const player = world.with('isLocalPlayer', 'weaponSlots', 'passiveSlots', 'stats').first;
  if (!player) return;

  if (choiceBlocked()) {
    deferredLevels++;
    return;
  }

  pendingUpgradesCount++;
  if (!uiState.showUpgrade) advanceChoices(player);
}

/** Drain automatic choices without recursion. Pauses, reloads, manual picks
 * and skips all use the same path, preserving exactly one spend per level. */
function advanceChoices(player: Entity) {
  const mode = getUpgradeAssist();
  while (pendingUpgradesCount > 0) {
    pendingUpgradesCount--;
    const choices = selectWeightedChoices(generateUpgradePool(player), UPGRADE_CHOICES);
    const onlyHeal = choices.length === 1 && choices[0].type === 'health';
    const choice = onlyHeal ? choices[0] : assistedChoice(mode, choices, player);
    if (!choice) {
      isGamePaused = true;
      setMusicDucked(true);
      uiState.upgradeChoices = choices;
      uiState.showUpgrade = true;
      return;
    }
    spendLevel(player, choice);
    if (choice.type.endsWith('_new') && !uiState.toast) showToast('Equipped ' + choice.name);
  }
  if (uiState.showUpgrade || isGamePaused) setMusicDucked(false);
  isGamePaused = false;
  uiState.showUpgrade = false;
  uiState.upgradeChoices = [];
}

function spendLevel(player: Entity, option?: UpgradeOption) {
  player.spentUpgrades = (player.spentUpgrades ?? 0) + 1;
  if (option) applyOptionEffect(player, option);
}

// --- POOL GENERATION ---
function generateUpgradePool(player: Entity): UpgradeOption[] {
  const pool: UpgradeOption[] = [];
  const weaponSlots: WeaponSlot[] = player.weaponSlots || [];
  const passiveSlots: PassiveSlot[] = player.passiveSlots || [];

  const ownedWeaponIds = new Set(weaponSlots.map((s) => s.weaponId));
  const ownedPassiveIds = new Set(passiveSlots.map((s) => s.passiveId));

  // 1. Weapon level-ups (owned weapons not at max)
  for (const slot of weaponSlots) {
    if (canLevelUp(slot.weaponId, slot.level)) {
      const def = WEAPONS[slot.weaponId];
      const nextLevel = slot.level + 1;
      pool.push({
        type: 'weapon_level',
        id: slot.weaponId,
        name: def.name,
        description: weaponUpgradeText(slot.weaponId, slot.level),
        currentLevel: slot.level,
        nextLevel,
        weight: 70, // High priority for owned weapons
        icon: getWeaponIcon(slot.weaponId),
        rarity: nextLevel >= def.maxLevel ? 'epic' : nextLevel >= 5 ? 'rare' : 'common',
      });
    }
  }

  // 2. New weapons (if slots available). Locked weapons stay out of the pool
  // until their achievement is earned — the unlock carrot.
  if (weaponSlots.length < MAX_WEAPON_SLOTS) {
    for (const def of getBaseWeapons()) {
      if (!isWeaponUnlocked(def.id)) continue;
      if (!ownedWeaponIds.has(def.id)) {
        pool.push({
          type: 'weapon_new',
          id: def.id,
          name: def.name,
          description: def.description,
          weight: 30,
          icon: getWeaponIcon(def.id),
          rarity: 'rare',
        });
      }
    }
  }

  // 3. Passive level-ups (owned passives not at max)
  for (const slot of passiveSlots) {
    if (canLevelUpPassive(slot.passiveId, slot.level)) {
      const def = PASSIVES[slot.passiveId];
      const nextLevel = slot.level + 1;
      pool.push({
        type: 'passive_level',
        id: slot.passiveId,
        name: def.name,
        description: passiveRank(def, nextLevel).description,
        currentLevel: slot.level,
        nextLevel,
        weight: 60,
        icon: getPassiveIcon(slot.passiveId),
        rarity: nextLevel >= def.maxLevel ? 'rare' : 'common',
      });
    }
  }

  // 4. New passives (if slots available)
  if (passiveSlots.filter((s) => s.passiveId !== 'scavenger_chip').length < MAX_PASSIVE_SLOTS) {
    for (const def of getAllPassives()) {
      if (def.exclusive) continue; // map-exclusive items are found in the world
      if (!ownedPassiveIds.has(def.id)) {
        pool.push({
          type: 'passive_new',
          id: def.id,
          name: def.name,
          description: def.description,
          weight: 40,
          icon: getPassiveIcon(def.id),
          rarity: 'uncommon',
        });
      }
    }
  }

  // 5. Exploits are NO LONGER offered on level-up. They are building-only:
  // the sole source is winning a breach dive under the hard gate in
  // BreachSystem.completeBreachWin -> ExploitRegistry.tryGrantRootkit. Keeping
  // them out of the level-up pool is what makes them rare and worth the dive.

  // 6. Health heal (always available as fallback)
  pool.push({
    type: 'health',
    id: 'health_boost',
    name: 'HEALTH RECHARGE',
    description: 'Restore 20 HP',
    weight: 15, // Low priority - appears less often unless pool is small
    icon: '💚',
    rarity: 'common',
  });

  // Two blacklists, with deliberately different reach.
  //
  // bannedUpgradeIds is spent in-run with BANISH and removes the option
  // outright. purgedUpgradeIds is bought once with PURGE ranks and persists
  // across every run — but it only bars an item from being OFFERED AS NEW.
  //
  // That distinction matters: option ids are the raw weapon/passive id, shared
  // between the "take this" and the "level this up" entries. Filtering purges
  // by id alone would mean purging a weapon you later start with silently
  // bricks its level-ups for the whole run.
  const available = pool.filter((opt) => {
    if (opt.type === 'health') return true;
    if (uiState.bannedUpgradeIds.includes(opt.id)) return false;
    const isNewOffer = opt.type === 'weapon_new' || opt.type === 'passive_new';
    if (isNewOffer && uiState.purgedUpgradeIds.includes(opt.id)) return false;
    return true;
  });
  // Preserve the terminal fallback for a maxed build. Never waste one of
  // the three offers on a heal that would restore zero health.
  if (available.length > 1 && player.health && player.health.current >= player.health.max)
    return available.filter((o) => o.type !== 'health');
  return available;
}

// --- WEIGHTED SELECTION ---
function selectWeightedChoices(pool: UpgradeOption[], count: number): UpgradeOption[] {
  if (pool.length <= count) return [...pool];

  const selected: UpgradeOption[] = [];
  const remaining = [...pool];

  for (let i = 0; i < count && remaining.length > 0; i++) {
    const totalWeight = remaining.reduce((sum, opt) => sum + opt.weight, 0);
    let roll = Math.random() * totalWeight;

    for (let j = 0; j < remaining.length; j++) {
      roll -= remaining[j].weight;
      if (roll <= 0) {
        selected.push(remaining[j]);
        remaining.splice(j, 1);
        break;
      }
    }
  }

  return selected;
}

// --- UPGRADE APPLICATION ---
function applyOptionEffect(player: Entity, option: UpgradeOption) {
  switch (option.type) {
    case 'weapon_new':
      addNewWeapon(player, option.id);
      break;
    case 'weapon_level':
      levelUpWeapon(player, option.id);
      break;
    case 'passive_new':
      addNewPassive(player, option.id);
      break;
    case 'passive_level':
      levelUpPassive(player, option.id);
      break;
    case 'health':
      applyHealthUpgrade(player);
      break;
  }

  // Recalculate stats from passives
  recalculateStats(player);
}

/**
 * Chest ceremony: roll `count` random upgrades from the current pool and
 * apply them immediately (VS-style — chests pick for you). Returns what was
 * granted so the ceremony modal can reveal it item by item.
 */
export function applyRandomChestRewards(
  count: number,
): { name: string; icon: string; detail: string }[] {
  const player = world.with('isLocalPlayer', 'weaponSlots', 'passiveSlots', 'stats').first;
  if (!player) return [];

  const granted: { name: string; icon: string; detail: string }[] = [];
  for (let i = 0; i < count; i++) {
    // Chests no longer grant exploits — exploits are building-only (won from a
    // breach dive under the hard gate in BreachSystem). Chests stay focused on
    // weapons, passives, and heals.
    const pool = generateUpgradePool(player);
    // Chests prefer real upgrades; health only when nothing else remains.
    const nonHealth = pool.filter((o) => o.type !== 'health');
    const usable = nonHealth.length > 0 ? nonHealth : pool;
    if (usable.length === 0) break;

    const totalWeight = usable.reduce((sum, o) => sum + o.weight, 0);
    let roll = Math.random() * totalWeight;
    let picked = usable[0];
    for (const o of usable) {
      roll -= o.weight;
      if (roll <= 0) {
        picked = o;
        break;
      }
    }

    applyOptionEffect(player, picked);
    granted.push({
      name: picked.name,
      icon: picked.icon || '📦',
      detail:
        picked.type === 'health'
          ? 'HP restored'
          : picked.nextLevel
            ? `LV ${picked.currentLevel} → ${picked.nextLevel}`
            : 'NEW',
    });
  }

  // Keep the Svelte HUD inventory in sync with the silently-applied items.
  uiState.weaponSlots = [...(player.weaponSlots || [])];
  uiState.passiveSlots = [...(player.passiveSlots || [])];
  return granted;
}

/**
 * Apply the chosen upgrade option and, if queued level-ups remain, open the
 * next modal; otherwise unpause the game.
 *
 * @param {UpgradeOption} option - the upgrade option the player selected
 */
export function selectUpgrade(option: UpgradeOption) {
  const player = world.with('isLocalPlayer', 'weaponSlots', 'passiveSlots', 'stats').first;
  if (!player) return;

  if (!uiState.showUpgrade || !uiState.upgradeChoices.includes(option)) return;
  spendLevel(player, option);
  advanceChoices(player);
}

// --- WEAPON OPERATIONS ---
function addNewWeapon(player: Entity, weaponId: string) {
  const def = WEAPONS[weaponId];
  if (!def) return;

  const slots: WeaponSlot[] = player.weaponSlots || [];
  slots.push({ weaponId, level: 1 });
  player.weaponSlots = slots;

  createWeapon(player, weaponId, 1, 0.5);
  dlog(`[Upgrade] Added weapon: ${def.name}`);
}

function levelUpWeapon(player: Entity, weaponId: string) {
  const slots: WeaponSlot[] = player.weaponSlots || [];
  const slot = slots.find((s) => s.weaponId === weaponId);
  if (!slot) return;

  slot.level++;

  const def = WEAPONS[weaponId];
  syncWeapons(player);

  dlog(`[Upgrade] Leveled up ${def.name} to ${slot.level}`);
}

// --- PASSIVE OPERATIONS ---
function addNewPassive(player: Entity, passiveId: string) {
  const def = PASSIVES[passiveId];
  if (!def) return;

  const slots: PassiveSlot[] = player.passiveSlots || [];
  slots.push({ passiveId, level: 1 });
  player.passiveSlots = slots;

  dlog(`[Upgrade] Added passive: ${def.name}`);
}

// --- HEALTH RECHARGE ---
function applyHealthUpgrade(player: Entity) {
  if (player.health && player.health.current > 0) {
    player.healthRecharges = (player.healthRecharges ?? 0) + 1;
    player.health.current = Math.min(player.health.current + 20, player.health.max);
  }
  dlog('[Upgrade] Health recharge applied (+20 HP)');
}

function levelUpPassive(player: Entity, passiveId: string) {
  const slots: PassiveSlot[] = player.passiveSlots || [];
  const slot = slots.find((s) => s.passiveId === passiveId);
  if (!slot) return;

  slot.level++;

  const def = PASSIVES[passiveId];
  dlog(`[Upgrade] Leveled up ${def.name} to ${slot.level}`);
}

/**
 * Spend one reroll to replace the current upgrade choices with freshly rolled ones.
 */
export function rerollUpgradeChoices() {
  if (!uiState.showUpgrade || uiState.runRerolls <= 0) return;
  uiState.runRerolls--;

  const player = world.with('isLocalPlayer', 'weaponSlots', 'passiveSlots', 'stats').first;
  if (!player) return;

  const options = generateUpgradePool(player);
  const choices = selectWeightedChoices(options, UPGRADE_CHOICES);
  uiState.upgradeChoices = choices;
  haptics.select();
}

/**
 * Permanently remove one upgrade option from the run's pool, then reroll choices.
 *
 * @param {string} optionId - the id of the upgrade option to banish
 */
export function banishUpgradeOption(optionId: string) {
  if (
    !uiState.showUpgrade ||
    uiState.runBanishes <= 0 ||
    !uiState.upgradeChoices.some((card) => card.id === optionId && card.type !== 'health')
  )
    return;
  uiState.runBanishes--;

  uiState.bannedUpgradeIds.push(optionId);

  // Trigger a free reroll to refresh the choices
  const player = world.with('isLocalPlayer', 'weaponSlots', 'passiveSlots', 'stats').first;
  if (!player) return;

  const options = generateUpgradePool(player);
  const choices = selectWeightedChoices(options, UPGRADE_CHOICES);
  uiState.upgradeChoices = choices;
  haptics.select();
}

/**
 * Spend one skip to decline this level-up entirely.
 *
 * Declining is a real choice in this genre: taking a weapon you do not want
 * costs a slot for the rest of the run, and with only three rerolls a bad roll
 * used to be something you simply had to accept. Skipping advances the queued
 * level-ups exactly as picking would, so the run keeps moving.
 */
export function skipUpgradeChoice() {
  if (!uiState.showUpgrade || uiState.runSkips <= 0) return;
  const player = world.with('isLocalPlayer', 'weaponSlots', 'passiveSlots', 'stats').first;
  if (!player) return;
  uiState.runSkips--;
  spendLevel(player);
  advanceChoices(player);
  haptics.select();
}
