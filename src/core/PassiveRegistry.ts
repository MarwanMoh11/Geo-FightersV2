/**
 * Passive bonuses apply once per level. Each weapon defines its own
 * evolution requirement in WeaponRegistry.
 */

import type { PlayerStats } from './PlayerStats';

// --- PASSIVE DEFINITION ---
interface PassiveBonus {
  description: string;
  statBonuses: Partial<PlayerStats>;
}

export interface PassiveDef extends PassiveBonus {
  id: string;
  name: string;
  evenLevels?: PassiveBonus;
  maxLevel: number;
  /** Map-exclusive items never appear in the level-up pool — they are found in the world. */
  exclusive?: boolean;
}

// --- PASSIVE REGISTRY ---
export const PASSIVES: Record<string, PassiveDef> = {
  // ========================================
  // MAP-EXCLUSIVE ITEMS (found in the world, never offered on level-up)
  // ========================================
  scavenger_chip: {
    id: 'scavenger_chip',
    name: 'SCAVENGER CHIP',
    description:
      'Stash Den reward. +25% credits, +15% magnet and 1 HP on credit drops, once per second.',
    statBonuses: { magnet: 0.15 },
    maxLevel: 1,
    exclusive: true,
  },

  // ========================================
  // OFFENSIVE PASSIVES
  // ========================================
  power_cell: {
    id: 'power_cell',
    name: 'POWER CELL',
    description: '+10% damage, −0.5 armor',
    statBonuses: { might: 0.1, armor: -0.5 },
    maxLevel: 5,
  },

  accelerator_chip: {
    id: 'accelerator_chip',
    name: 'ACCELERATOR CHIP',
    description: '+8% projectile speed',
    statBonuses: { projectileSpeed: 0.08 },
    maxLevel: 5,
  },

  capacitor: {
    id: 'capacitor',
    name: 'CAPACITOR',
    description: '+10% area, −3% movement speed',
    statBonuses: { area: 0.1, moveSpeed: -0.03 },
    maxLevel: 5,
  },

  // ========================================
  // UTILITY PASSIVES
  // ========================================
  cooling_system: {
    id: 'cooling_system',
    name: 'COOLING SYSTEM',
    description: '+10% projectile lifetime',
    statBonuses: { duration: 0.1 },
    maxLevel: 5,
  },

  clock_skipper: {
    id: 'clock_skipper',
    name: 'CLOCK SKIPPER',
    description: '−5% cooldown',
    statBonuses: { cooldown: 0.05 },
    maxLevel: 5,
  },

  magnet_loader: {
    id: 'magnet_loader',
    name: 'MAGNET LOADER',
    description: '+25% XP pickup radius',
    statBonuses: { magnet: 0.25 },
    maxLevel: 5,
  },

  // ========================================
  // DEFENSIVE PASSIVES
  // ========================================
  shield_matrix: {
    id: 'shield_matrix',
    name: 'SHIELD MATRIX',
    description: '+1 armor',
    statBonuses: { armor: 1 },
    maxLevel: 5,
  },

  regen_module: {
    id: 'regen_module',
    name: 'REGEN MODULE',
    description: '+0.2 HP per second',
    statBonuses: { recovery: 0.2 },
    maxLevel: 5,
  },

  speed_boosters: {
    id: 'speed_boosters',
    name: 'SPEED BOOSTERS',
    description: '+10% movement speed, −0.5 armor',
    statBonuses: { moveSpeed: 0.1, armor: -0.5 },
    maxLevel: 5,
  },

  // ========================================
  // SPECIALTY PASSIVES
  // ========================================
  ai_core: {
    id: 'ai_core',
    name: 'AI CORE',
    // Previously +0.5 rounded to 1, 1, 2, 2, 3. Preserve that shot count
    // and give the intervening levels a benefit for drones and shots alike.
    description: '+1 projectile',
    statBonuses: { amount: 1 },
    evenLevels: { description: '+5% area', statBonuses: { area: 0.05 } },
    maxLevel: 5,
  },

  optics_suite: {
    id: 'optics_suite',
    name: 'OPTICS SUITE',
    description: '+8% projectile lifetime',
    statBonuses: { duration: 0.08 },
    maxLevel: 5,
  },

  signal_booster: {
    id: 'signal_booster',
    name: 'SIGNAL BOOSTER',
    description: '+10% luck',
    statBonuses: { luck: 0.1 },
    maxLevel: 5,
  },

  targeting_os: {
    id: 'targeting_os',
    name: 'TARGETING OS',
    description: '+8% area',
    statBonuses: { area: 0.08 },
    maxLevel: 5,
  },

  quantum_regulator: {
    id: 'quantum_regulator',
    name: 'QUANTUM REGULATOR',
    description: '+10% curse (more enemies)',
    statBonuses: { curse: 0.1 },
    maxLevel: 5,
  },

  debug_suite: {
    id: 'debug_suite',
    name: 'DEBUG SUITE',
    description: '+8% area, −5% cooldown',
    statBonuses: { area: 0.08, cooldown: 0.05 },
    maxLevel: 5,
  },
};

// --- HELPER FUNCTIONS ---

export function passiveRank(def: PassiveDef, rank: number): PassiveBonus {
  return rank % 2 === 0 && def.evenLevels ? def.evenLevels : def;
}

export function getPassiveBonusesAtLevel(passiveId: string, level: number): Partial<PlayerStats> {
  const def = PASSIVES[passiveId];
  if (!def) return {};

  const clampedLevel = Math.min(level, def.maxLevel);
  const bonuses: Partial<PlayerStats> = {};

  for (let rank = 1; rank <= clampedLevel; rank++) {
    const perRank = passiveRank(def, rank).statBonuses;
    for (const key in perRank) {
      const stat = key as keyof PlayerStats;
      bonuses[stat] = (bonuses[stat] ?? 0) + perRank[stat]!;
    }
  }

  return bonuses;
}

export function canLevelUpPassive(passiveId: string, currentLevel: number): boolean {
  const def = PASSIVES[passiveId];
  if (!def) return false;
  return currentLevel < def.maxLevel;
}

export function getAllPassives(): PassiveDef[] {
  return Object.values(PASSIVES);
}
