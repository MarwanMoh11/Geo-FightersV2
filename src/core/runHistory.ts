import { CHARACTER_IDS } from '../../shared/protocol.js';
import { CORRUPTION_MAX } from './corruption';
import { isRecord, readJson, writeLocal } from './storage';
import type { ArenaId } from './LevelData';
import type { PassiveSlot, WeaponSlot } from './world';

export const THREATS = {
  swarm: {
    name: 'Swarm contact',
    tip: 'Circle the pack and leave yourself a lane through the next wave.',
  },
  shot: {
    name: 'Enemy fire',
    tip: 'Move across incoming shots. Double back after the volley passes.',
  },
  boss: {
    name: 'Boss collision',
    tip: 'Keep circling System Corruption. Leave room to slip past its hull.',
  },
  wave: {
    name: 'Boss shockwave',
    tip: 'Back away when the boss winds up. The ring stops after 12 units.',
  },
  train: {
    name: 'Maglev train',
    tip: 'Cross the flashing rails at a right angle to get clear faster.',
  },
  strike: {
    name: 'Orbital strike',
    tip: 'Lead the swarm into a marked circle, then leave before impact.',
  },
  leak: {
    name: 'Data leak',
    tip: 'Red zones drain health. Lead enemies through them and stay outside.',
  },
};
export type Threat = keyof typeof THREATS;
export function isThreat(id: unknown): id is Threat {
  return typeof id === 'string' && Object.hasOwn(THREATS, id);
}

export interface RunRecord {
  at: number;
  fighter: string;
  mode: 'solo' | 'daily' | 'coop' | 'endless';
  arena: ArenaId;
  corruption: number;
  victory: boolean;
  cause?: Threat;
  time: number;
  level: number;
  score: number;
  kills: number;
  combo: number;
  damage: number;
  protocol: string;
  weapons: WeaponSlot[];
  passives: PassiveSlot[];
  exploits: string[];
}

const KEY = 'geo_recent_runs';
export const HISTORY_LIMIT = 10;

export function readRunHistory(): RunRecord[] {
  const saved = readJson(KEY);
  return isRunHistory(saved) ? saved : [];
}

export function saveRunRecord(run: RunRecord) {
  if (!isRunRecord(run)) return;
  const list = [run, ...readRunHistory().slice(0, HISTORY_LIMIT - 1)];
  writeLocal(KEY, JSON.stringify(list));
}

// History also travels with the profile. It contains local run numbers and
// equipment IDs only. Never store room credentials, callsigns or other seats.
const keys = new Set<keyof RunRecord>([
  'at',
  'fighter',
  'mode',
  'arena',
  'corruption',
  'victory',
  'cause',
  'time',
  'level',
  'score',
  'kills',
  'combo',
  'damage',
  'protocol',
  'weapons',
  'passives',
  'exploits',
]);

function count(n: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max;
}

function item(id: unknown): id is string {
  // Allow equipment from an earlier edition without loading the entire game
  // while the portal is still checking cloud storage at boot.
  return typeof id === 'string' && /^[a-z][a-z0-9_]{0,47}$/.test(id) && id !== 'constructor';
}

function gear(list: unknown, id: 'weaponId' | 'passiveId') {
  return (
    Array.isArray(list) &&
    (list.length <= 6 ||
      (id === 'passiveId' &&
        list.length === 7 &&
        list.some((slot) => isRecord(slot) && slot.passiveId === 'scavenger_chip'))) &&
    list.every(
      (slot) =>
        isRecord(slot) &&
        Object.keys(slot).length === 2 &&
        item(slot[id]) &&
        count(slot.level, 1, 99),
    ) &&
    new Set(list.map((slot) => slot[id])).size === list.length
  );
}

export function isRunRecord(r: unknown): r is RunRecord {
  return (
    isRecord(r) &&
    Object.keys(r).every((key) => keys.has(key as keyof RunRecord)) &&
    count(r.at, 0, 8640000000000000) &&
    typeof r.fighter === 'string' &&
    CHARACTER_IDS.includes(r.fighter) &&
    (r.mode === 'solo' || r.mode === 'daily' || r.mode === 'coop' || r.mode === 'endless') &&
    (r.arena === 'pit' || r.arena === 'data_core') &&
    count(r.corruption, 0, CORRUPTION_MAX) &&
    typeof r.victory === 'boolean' &&
    (r.cause === undefined || isThreat(r.cause)) &&
    count(r.time) &&
    count(r.level, 1) &&
    count(r.score) &&
    count(r.kills) &&
    count(r.combo) &&
    count(r.damage) &&
    (r.protocol === '' || item(r.protocol)) &&
    gear(r.weapons, 'weaponId') &&
    gear(r.passives, 'passiveId') &&
    Array.isArray(r.exploits) &&
    r.exploits.length <= 3 &&
    r.exploits.every(item)
  );
}

export function isRunHistory(records: unknown): records is RunRecord[] {
  return Array.isArray(records) && records.length <= HISTORY_LIMIT && records.every(isRunRecord);
}
