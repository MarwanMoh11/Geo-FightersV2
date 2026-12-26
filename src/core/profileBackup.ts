import { SOLO_KEY } from './soloCheckpoint';
import { isProfileEntry, readProfile } from './profileData';
import { isRecord, readLocal, storageAvailable } from './storage';

const PREVIOUS = 'geofighters_restore_point';
export const MAX_BACKUP_BYTES = 128 * 1024;
const required = [
  'geo_credits',
  'geo_lifetime_stats',
  'geo_unlocked_achievements',
  'geo_permanent_upgrades',
];
type Data = Record<string, string>;
export interface ProfileBackup {
  game: 'GeoFighters';
  version: 1;
  savedAt: number;
  data: Data;
}

function validIds(value: unknown) {
  return (
    Array.isArray(value) &&
    value.length <= 512 &&
    value.every((v) => typeof v === 'string' && /^[a-z0-9_-]{1,96}$/i.test(v))
  );
}
function validCount(n: unknown) {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER;
}
function validDate(d: unknown) {
  return typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
}

function validEntry(key: string, raw: unknown) {
  if (!isProfileEntry(key, raw)) return false;
  switch (key) {
    case 'geo_player_name':
      return !/[\p{Cc}]/u.test(raw);
    case 'geo_unlocked_achievements':
    case 'geo_purged_upgrades':
      return validIds(JSON.parse(raw));
    case 'geo_permanent_upgrades':
      return Object.values(JSON.parse(raw)).every((v) => validCount(v) && Number.isSafeInteger(v));
    case 'geo_lifetime_stats': {
      const stats = JSON.parse(raw);
      return (
        validCount(stats.runs) &&
        validCount(stats.kills) &&
        Object.entries(stats).every(([key, v]) =>
          key === 'lastDailyDate' ? v === '' || validDate(v) : validCount(v),
        )
      );
    }
    case 'geo_daily_state': {
      const daily = JSON.parse(raw);
      return (
        validDate(daily.dateKey) &&
        validCount(daily.score) &&
        validCount(daily.bestScore) &&
        (daily.attempted === undefined || typeof daily.attempted === 'boolean')
      );
    }
    case 'geo_daily_quests': {
      const daily = JSON.parse(raw);
      return validDate(daily.dateKey) && validIds(daily.questIds) && validIds(daily.claimed);
    }
    default:
      return true;
  }
}

/** The portable format is a complete replacement. Reject the whole file
 * if a field is damaged, from a later version, or belongs to this device. */
export function parseBackup(raw: string): ProfileBackup | null {
  if (!raw || raw.length > MAX_BACKUP_BYTES) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (
      !isRecord(value) ||
      value.game !== 'GeoFighters' ||
      value.version !== 1 ||
      !Number.isSafeInteger(value.savedAt) ||
      !validCount(value.savedAt) ||
      Number(value.savedAt) > 8.64e15 ||
      !isRecord(value.data)
    )
      return null;
    const data = value.data;
    if (required.some((k) => !Object.hasOwn(data, k)) || Object.keys(data).length > 256)
      return null;
    for (const [key, v] of Object.entries(data)) if (!validEntry(key, v)) return null;
    return { game: 'GeoFighters', version: 1, savedAt: Number(value.savedAt), data: data as Data };
  } catch {
    return null;
  }
}

export function makeBackup(current: {
  credits: number;
  stats: object;
  unlocked: string[];
  ranks: Record<string, number>;
}): ProfileBackup {
  const data = readProfile();
  // Normalize a repaired legacy save. Current readers have already removed
  // invalid achievements, nonfinite counters and unknown shop tracks.
  data.geo_credits = JSON.stringify(current.credits);
  data.geo_lifetime_stats = JSON.stringify(current.stats);
  data.geo_unlocked_achievements = JSON.stringify(current.unlocked);
  data.geo_permanent_upgrades = JSON.stringify(current.ranks);
  for (const [key, v] of Object.entries(data)) if (!validEntry(key, v)) delete data[key];
  return { game: 'GeoFighters', version: 1, savedAt: Date.now(), data };
}

export function previousBackup() {
  return parseBackup(readLocal(PREVIOUS) ?? '');
}

/** Keep a restorable copy of the old profile before touching any of its
 * fields. Settings, network addresses and room credentials never move. */
export function replaceProfile(backup: ProfileBackup, current: ProfileBackup): boolean {
  if (!storageAvailable()) return false;
  const next = parseBackup(JSON.stringify(backup));
  const old = parseBackup(JSON.stringify(current));
  if (!next || !old) return false;
  const journal = new Map<string, string | null>();
  try {
    const storage = window.localStorage;
    const keys = new Set([...Object.keys(readProfile()), ...Object.keys(next.data)]);
    function write(key: string, value: string | null) {
      const previous = storage.getItem(key);
      if (previous === value) return;
      journal.set(key, previous);
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, value);
      if (storage.getItem(key) !== value) throw new Error('Storage did not retain the field');
    }
    write(PREVIOUS, JSON.stringify(old));
    write(SOLO_KEY, null);
    for (const key of keys) write(key, next.data[key] ?? null);
    return true;
  } catch {
    // Browsers can also deny writes midway through a quota-limited import.
    for (const [key, value] of [...journal].reverse()) {
      try {
        if (value === null) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, value);
      } catch {
        /* The pre-import recovery point is written first. */
      }
    }
    return false;
  }
}
