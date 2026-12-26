/** Shared whitelist for portal cloud sync and player-controlled backups.
 * Keep this independent of UI modules, which read saves during startup. */
import { isRunHistory } from './runHistory';
import { CHARACTER_IDS } from '../../shared/protocol.js';
import { CORRUPTION_MAX } from './corruption';
import { isRecord, localKeys, readLocal } from './storage';

export function isProfileEntry(key: string, value: unknown): value is string {
  if (typeof value !== 'string' || !key.startsWith('geo_')) return false;
  if (key === 'geo_player_name') return value.length <= 64;
  if (key === 'geo_arena') return value === 'pit' || value === 'data_core';
  if (key === 'geo_onboarded' || /^geo_(?:tip|breach_rules)_[a-z0-9_-]{1,48}$/i.test(key)) {
    return value === '1' || value === '0';
  }
  // A bad cloud entry must not replace a usable local one. The profile
  // readers apply their per-field limits when the app starts.
  try {
    const parsed: unknown = JSON.parse(value);
    switch (key) {
      case 'geo_recent_runs':
        return isRunHistory(parsed);
      case 'geo_selected_character':
        return typeof parsed === 'string' && CHARACTER_IDS.includes(parsed);
      case 'geo_corruption_v3':
        return (
          typeof parsed === 'number' &&
          Number.isInteger(parsed) &&
          parsed >= 0 &&
          parsed <= CORRUPTION_MAX
        );
      case 'geo_credits':
        return typeof parsed === 'number' && Number.isSafeInteger(parsed) && parsed >= 0;
      case 'geo_exploits_revealed':
        return typeof parsed === 'boolean';
      case 'geo_purged_upgrades':
      case 'geo_unlocked_achievements':
        return Array.isArray(parsed);
      case 'geo_permanent_upgrades':
      case 'geo_lifetime_stats':
      case 'geo_daily_state':
      case 'geo_daily_quests':
        return isRecord(parsed);
      default:
        return false;
    }
  } catch {
    return false;
  }
}

export function readProfile() {
  const data: Record<string, string> = {};
  for (const key of localKeys()) {
    if (!key.startsWith('geo_')) continue;
    const value = readLocal(key);
    if (isProfileEntry(key, value)) data[key] = value;
  }
  return data;
}
