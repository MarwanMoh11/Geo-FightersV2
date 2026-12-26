import { uiState } from './UIState.svelte';

/**
 * PlayerStats - Global stat pool for Vampire Survivors-style scaling
 *
 * All weapons and systems read from this shared stat pool.
 * Stats are multiplicative by default (1.0 = 100% = no change).
 */

// --- STAT INTERFACE ---
export interface PlayerStats {
  // Offensive
  might: number; // Damage multiplier (1.0 = base damage)
  area: number; // Hitbox/AoE size multiplier
  cooldown: number; // Cooldown reduction (0.0 = none, 0.5 = 50% faster)
  projectileSpeed: number; // Bullet speed multiplier
  duration: number; // Projectile lifetime multiplier
  amount: number; // Extra projectiles (additive)

  // Defensive
  armor: number; // Flat damage reduction
  maxHealth: number; // Bonus max HP (additive)
  recovery: number; // HP regen per second

  // Utility
  moveSpeed: number; // Movement speed multiplier
  magnet: number; // XP pickup radius multiplier
  luck: number; // Affects rarity/crits

  // Self-imposed difficulty
  curse: number; // Enemy HP/speed/spawn multiplier (1.0 = normal)
}

// --- HARD CAPS ---
export const STAT_CAPS = {
  // Minimum cooldown multiplier (can't go below 30% of base cooldown)
  MIN_COOLDOWN_MULT: 0.3,

  // Maximum extra projectiles
  MAX_AMOUNT: 5,

  // Maximum area scaling
  MAX_AREA: 3.0,

  // Maximum might
  MAX_MIGHT: 5.0,

  // Armor can't reduce damage below 1
  MIN_DAMAGE_AFTER_ARMOR: 1,
};

// --- DEFAULT STATS ---
export function getDefaultStats(ranks = uiState.permanentUpgrades): PlayerStats {
  // A new seat and an older save can both provide a partial rank table.
  const { might = 0, armor = 0, maxHealth = 0, moveSpeed = 0, magnet = 0, luck = 0 } = ranks;
  return {
    // Offensive (all start at 1.0 = no bonus)
    might: 1.0 + might * 0.1, // +10% per level
    area: 1.0,
    cooldown: 0.0, // 0% reduction
    projectileSpeed: 1.0,
    duration: 1.0,
    amount: 0,

    // Defensive
    armor: armor * 1, // +1 Armor per level
    maxHealth: maxHealth * 10, // +10 Max Health per level
    recovery: 0,

    // Utility
    moveSpeed: 1.0 + moveSpeed * 0.05, // +5% speed per level
    magnet: 1.0 + magnet * 0.2, // +20% pickup area per level
    luck: 1.0 + luck * 0.1, // +10% luck per level

    // Difficulty
    curse: 1.0,
  };
}

/** Apply overflow from the original loadout once. Repeated firing must
 * never feed uncapped stats back into the next volley. */
export function getEffectiveCooldown(s: PlayerStats) {
  const extra = Math.max(0, s.might - STAT_CAPS.MAX_MIGHT) * 0.1;
  return Math.max(STAT_CAPS.MIN_COOLDOWN_MULT, 1 - s.cooldown - extra);
}
export function getEffectiveDamage(base: number, s: PlayerStats) {
  const extra = Math.max(0, s.cooldown - (1 - STAT_CAPS.MIN_COOLDOWN_MULT)) * 0.5;
  return base > 0
    ? Math.max(1, Math.floor(base * Math.min(s.might + extra, STAT_CAPS.MAX_MIGHT)))
    : 0;
}
export function getEffectiveArea(base: number, s: PlayerStats) {
  const extra = Math.max(0, s.amount - STAT_CAPS.MAX_AMOUNT) * 0.2;
  return base * Math.min(s.area + extra, STAT_CAPS.MAX_AREA);
}
export function getEffectiveAmount(base: number, s: PlayerStats) {
  const extra = Math.floor(Math.max(0, s.area - STAT_CAPS.MAX_AREA) / 0.5);
  return Math.max(1, Math.round(base + Math.min(s.amount + extra, STAT_CAPS.MAX_AMOUNT)));
}
