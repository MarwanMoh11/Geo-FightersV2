/** One minute per wave. Ambient enemies refill a quota, while the scripted
 * rings, lines and elite packs run on independent clocks. After ten minutes
 * endless play extends the final wave.
 */

import { EnemyType } from './enemyTypes';

// --- DATA STRUCTURES ---

export interface WavePoolEntry {
  type: EnemyType;
  weight: number;
}

export interface Wave {
  /** Wave index == minute of the run (0-based) */
  minute: number;
  /** Minimum enemies alive; deficits are filled instantly */
  minAlive: number;
  /** Seconds between spawn ticks */
  interval: number;
  /** Weighted pool for quota fills and at-quota trickle */
  pool: WavePoolEntry[];
  /** HP multiplier applied to everything spawned during this wave */
  hpMult: number;
  /** Contact-damage multiplier (enemies hit harder each wave) */
  dmgMult: number;
  /** Move-speed multiplier (enemies get faster each wave) */
  speedMult: number;
}

export interface SwarmEvent {
  at: number; // seconds
  kind: 'ring' | 'line';
  type: EnemyType;
  count: number;
  /** Swarm bodies are brittle (VS bat swarms are near-1hp) */
  hpMult: number;
  /** Rings close faster than the ambient horde */
  speedMult: number;
}

export interface EliteEvent {
  at: number; // seconds
  type: EnemyType;
  count: number;
  announce?: string;
}

// Health, contact damage and movement each have their own progression.
export const STAGE_1_WAVES: Wave[] = [
  {
    minute: 0,
    minAlive: 40,
    interval: 0.55,
    hpMult: 0.5,
    dmgMult: 0.5,
    speedMult: 0.85,
    pool: [{ type: EnemyType.VIRUS, weight: 100 }],
  },
  {
    minute: 1,
    minAlive: 80,
    interval: 0.5,
    hpMult: 0.65,
    dmgMult: 0.6,
    speedMult: 0.9,
    pool: [
      { type: EnemyType.VIRUS, weight: 70 },
      { type: EnemyType.GLITCH, weight: 35 },
    ],
  },
  {
    minute: 2,
    minAlive: 110,
    interval: 0.45,
    hpMult: 0.85,
    dmgMult: 0.75,
    speedMult: 0.95,
    pool: [
      { type: EnemyType.VIRUS, weight: 60 },
      { type: EnemyType.GLITCH, weight: 50 },
    ],
  },
  {
    minute: 3,
    minAlive: 200,
    interval: 0.4,
    hpMult: 1.2,
    dmgMult: 1.0,
    speedMult: 1.0,
    pool: [
      { type: EnemyType.VIRUS, weight: 50 },
      { type: EnemyType.GLITCH, weight: 55 },
      { type: EnemyType.FIREWALL, weight: 8 },
      { type: EnemyType.SPITTER, weight: 6 },
    ],
  },
  {
    minute: 4,
    minAlive: 300,
    interval: 0.35,
    hpMult: 1.7,
    dmgMult: 1.3,
    speedMult: 1.05,
    pool: [
      { type: EnemyType.VIRUS, weight: 45 },
      { type: EnemyType.GLITCH, weight: 60 },
      { type: EnemyType.FIREWALL, weight: 10 },
      { type: EnemyType.SPITTER, weight: 6 },
    ],
  },
  {
    minute: 5,
    minAlive: 400,
    interval: 0.3,
    hpMult: 2.5,
    dmgMult: 1.7,
    speedMult: 1.1,
    pool: [
      { type: EnemyType.VIRUS, weight: 40 },
      { type: EnemyType.GLITCH, weight: 65 },
      { type: EnemyType.FIREWALL, weight: 12 },
      { type: EnemyType.SPITTER, weight: 6 },
      { type: EnemyType.STALKER, weight: 5 },
    ],
  },
  {
    minute: 6,
    minAlive: 500,
    interval: 0.25,
    hpMult: 3.5,
    dmgMult: 2.2,
    speedMult: 1.15,
    pool: [
      { type: EnemyType.VIRUS, weight: 35 },
      { type: EnemyType.GLITCH, weight: 70 },
      { type: EnemyType.FIREWALL, weight: 14 },
      { type: EnemyType.SPITTER, weight: 6 },
      { type: EnemyType.STALKER, weight: 5 },
    ],
  },
  {
    minute: 7,
    minAlive: 620,
    interval: 0.22,
    hpMult: 5.0,
    dmgMult: 2.8,
    speedMult: 1.2,
    pool: [
      { type: EnemyType.VIRUS, weight: 30 },
      { type: EnemyType.GLITCH, weight: 70 },
      { type: EnemyType.FIREWALL, weight: 16 },
      { type: EnemyType.SPITTER, weight: 6 },
      { type: EnemyType.STALKER, weight: 5 },
    ],
  },
  {
    minute: 8,
    minAlive: 720,
    interval: 0.18,
    hpMult: 7.0,
    dmgMult: 3.5,
    speedMult: 1.25,
    pool: [
      { type: EnemyType.VIRUS, weight: 25 },
      { type: EnemyType.GLITCH, weight: 70 },
      { type: EnemyType.FIREWALL, weight: 18 },
      { type: EnemyType.SPITTER, weight: 6 },
      { type: EnemyType.STALKER, weight: 5 },
    ],
  },
  {
    minute: 9,
    minAlive: 820,
    interval: 0.14,
    hpMult: 10.0,
    dmgMult: 4.5,
    speedMult: 1.3,
    pool: [
      { type: EnemyType.VIRUS, weight: 20 },
      { type: EnemyType.GLITCH, weight: 70 },
      { type: EnemyType.FIREWALL, weight: 20 },
      { type: EnemyType.SPITTER, weight: 6 },
      { type: EnemyType.STALKER, weight: 5 },
    ],
  },
];

/** Bulk and contact damage compound independently from the final wave's
 * authored values. Movement and density have caps to keep routes navigable. */
export const ENDLESS_GROWTH = {
  minAlivePerMinute: 60,
  minAliveCap: 950,
  /** Compounding rate: hpMult ×= (1 + this) per minute past 10:00. */
  hpMultPerMinute: 0.12,
  intervalFloor: 0.1,
  /** Move speed creeps too — capped, so the horde never simply outruns you. */
  speedPerMinute: 0.03,
  speedCap: 1.7,
};

// Timed rings and lines have their own speeds and fragile bodies.
export const STAGE_1_SWARMS: SwarmEvent[] = [
  { at: 60, kind: 'ring', type: EnemyType.VIRUS, count: 80, hpMult: 0.5, speedMult: 1.5 },
  { at: 90, kind: 'line', type: EnemyType.GLITCH, count: 65, hpMult: 0.5, speedMult: 1.4 },
  { at: 120, kind: 'ring', type: EnemyType.VIRUS, count: 120, hpMult: 0.5, speedMult: 1.5 },
  { at: 150, kind: 'line', type: EnemyType.GLITCH, count: 90, hpMult: 0.5, speedMult: 1.4 },
  { at: 180, kind: 'ring', type: EnemyType.VIRUS, count: 160, hpMult: 0.5, speedMult: 1.5 },
  { at: 210, kind: 'line', type: EnemyType.GLITCH, count: 120, hpMult: 0.5, speedMult: 1.4 },
  { at: 240, kind: 'ring', type: EnemyType.VIRUS, count: 200, hpMult: 0.5, speedMult: 1.5 },
  { at: 270, kind: 'line', type: EnemyType.GLITCH, count: 150, hpMult: 0.5, speedMult: 1.4 },
  { at: 300, kind: 'ring', type: EnemyType.VIRUS, count: 240, hpMult: 0.5, speedMult: 1.5 },
  { at: 330, kind: 'line', type: EnemyType.GLITCH, count: 180, hpMult: 0.5, speedMult: 1.4 },
  { at: 360, kind: 'ring', type: EnemyType.VIRUS, count: 280, hpMult: 0.5, speedMult: 1.5 },
  { at: 390, kind: 'line', type: EnemyType.GLITCH, count: 210, hpMult: 0.5, speedMult: 1.4 },
  { at: 420, kind: 'ring', type: EnemyType.VIRUS, count: 320, hpMult: 0.5, speedMult: 1.5 },
  { at: 450, kind: 'line', type: EnemyType.GLITCH, count: 240, hpMult: 0.5, speedMult: 1.4 },
  { at: 480, kind: 'ring', type: EnemyType.VIRUS, count: 360, hpMult: 0.5, speedMult: 1.5 },
  { at: 510, kind: 'line', type: EnemyType.GLITCH, count: 270, hpMult: 0.5, speedMult: 1.4 },
  { at: 540, kind: 'ring', type: EnemyType.VIRUS, count: 400, hpMult: 0.5, speedMult: 1.5 },
  { at: 570, kind: 'line', type: EnemyType.GLITCH, count: 300, hpMult: 0.5, speedMult: 1.4 },
];

export const ENDLESS_SWARM = {
  first: 630,
  interval: 45,
  base: { kind: 'ring' as const, type: EnemyType.VIRUS, hpMult: 0.5, speedMult: 1.5 },
  count: 200,
  countPerMinute: 12,
  countCap: 450,
};

// --- ELITE SCHEDULE (chest bearers + minibosses) ---
export const STAGE_1_ELITES: EliteEvent[] = [
  { at: 90, type: EnemyType.ENFORCER, count: 1 },
  { at: 120, type: EnemyType.WARDEN, count: 1 },
  { at: 150, type: EnemyType.ENFORCER, count: 2 },
  { at: 180, type: EnemyType.HYDRA, count: 1, announce: 'PROXY HYDRA ONLINE' },
  { at: 210, type: EnemyType.COLOSSUS, count: 1 },
  { at: 240, type: EnemyType.WARDEN, count: 2 },
  { at: 270, type: EnemyType.ENFORCER, count: 2 },
  { at: 300, type: EnemyType.HYDRA, count: 1, announce: 'PROXY HYDRA ONLINE' },
  { at: 305, type: EnemyType.WEAVER, count: 1 },
  { at: 330, type: EnemyType.COLOSSUS, count: 2 },
  { at: 360, type: EnemyType.WARDEN, count: 3 },
  { at: 390, type: EnemyType.ENFORCER, count: 3 },
  { at: 395, type: EnemyType.WEAVER, count: 1 },
  { at: 420, type: EnemyType.OVERSEER, count: 1, announce: 'OVERSEER ONLINE' },
  { at: 450, type: EnemyType.COLOSSUS, count: 2 },
  { at: 480, type: EnemyType.WARDEN, count: 3 },
  { at: 485, type: EnemyType.WEAVER, count: 2 },
  { at: 510, type: EnemyType.ENFORCER, count: 4 },
  { at: 540, type: EnemyType.HYDRA, count: 2, announce: 'PROXY HYDRA ONLINE' },
];

export const ENDLESS_ELITES = {
  first: 615,
  interval: 25,
  rotation: [
    EnemyType.ENFORCER,
    EnemyType.WARDEN,
    EnemyType.COLOSSUS,
    EnemyType.HYDRA,
    EnemyType.WEAVER,
    EnemyType.OVERSEER,
  ],
};

// --- HELPERS ---

export function getWave(elapsedSeconds: number): Wave {
  const idx = Math.max(0, Math.min(Math.floor(elapsedSeconds / 60), STAGE_1_WAVES.length - 1));
  return STAGE_1_WAVES[idx];
}

export function pickFromPool(pool: WavePoolEntry[]): EnemyType {
  let total = 0;
  for (const e of pool) total += e.weight;
  let roll = Math.random() * total;
  for (const e of pool) {
    if (roll < e.weight) return e.type;
    roll -= e.weight;
  }
  return pool[pool.length - 1].type;
}
