import { runScore } from '../../shared/scoring.js';
/**
 * DailyManager — the daily seeded run + daily quests.
 *
 * Daily run: everyone gets the same setup (character / corruption / protocol)
 * derived from the UTC date, one attempt per day, local best + streak. Quests:
 * three rotating goals that pay credits, evaluated when a run ends.
 */

import { uiState } from './UIState.svelte.ts';
import { CHARACTERS } from './CharacterRegistry';
import { PROTOCOLS } from './ProtocolRegistry';
import { recordDailyPlayed, depositCredits } from './ProgressManager';
import { world } from './world';
import { isEvolvedWeapon } from './WeaponRegistry';
import { QUEST_POOL, drawQuests, earnedQuests, type QuestDef, type RunSummary } from './quests';
import { readRecord, savedIds, savedNumber, writeLocal } from './storage';

// --- SEEDED RNG (mulberry32) ---
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function todayKey(): string {
  return new Date().toISOString().slice(0, 10); // UTC YYYY-MM-DD
}

function seedFromDate(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// --- DAILY RUN CONFIG ---
export interface DailyConfig {
  dateKey: string;
  characterId: string;
  corruption: number;
  protocolId: string;
}

export function getDailyConfig(): DailyConfig {
  const dateKey = todayKey();
  const rng = mulberry32(seedFromDate(dateKey));
  return {
    dateKey,
    characterId: CHARACTERS[Math.floor(rng() * CHARACTERS.length)].id,
    corruption: Math.floor(rng() * 4), // 0-3 (5 stays a self-set flex)
    protocolId: PROTOCOLS[Math.floor(rng() * PROTOCOLS.length)].id,
  };
}

interface DailyState {
  dateKey: string;
  attempted: boolean;
  score: number;
  bestScore: number; // all-time best daily score
}

const DAILY_KEY = 'geo_daily_state';

function loadDaily(): DailyState {
  const saved = readRecord(DAILY_KEY);
  const dateKey = todayKey();
  const today = saved.dateKey === dateKey;
  const score = Math.trunc(savedNumber(saved.score));
  return {
    dateKey,
    attempted: today && (saved.attempted === true || (saved.attempted === undefined && score > 0)),
    score: today ? score : 0,
    bestScore: Math.max(score, Math.trunc(savedNumber(saved.bestScore))),
  };
}

let daily = loadDaily();

function saveDaily(): void {
  writeLocal(DAILY_KEY, JSON.stringify(daily));
}

export function isDailyAvailable(): boolean {
  daily = loadDaily(); // re-check date rollover
  return !daily.attempted;
}

export function getDailyState(): DailyState {
  daily = loadDaily();
  return { ...daily };
}

let regular: { selectedCharacter: string; corruption: number } | null = null;
export function resetDailyRun() {
  if (regular) {
    uiState.selectedCharacter = regular.selectedCharacter;
    uiState.corruption = regular.corruption;
  }
  regular = null;
  uiState.lastDailyScore = null;
  uiState.questRewards = [];
  uiState.isDailyRun = false;
}

/** Configure uiState for the daily run. Call right before starting it. */
export function beginDailyRun(): void {
  const cfg = getDailyConfig();
  regular ??= { selectedCharacter: uiState.selectedCharacter, corruption: uiState.corruption };
  uiState.selectedCharacter = cfg.characterId;
  uiState.corruption = cfg.corruption;
  uiState.isDailyRun = true;
  daily = loadDaily();
  daily.attempted = true;
  saveDaily();
  recordDailyPlayed(cfg.dateKey);
}

// --- DAILY QUESTS ---
interface QuestState {
  dateKey: string;
  questIds: string[];
  claimed: string[]; // quest ids already paid out
}

const QUESTS_KEY = 'geo_daily_quests';

function rollQuests(): QuestState {
  const dateKey = todayKey();
  const rng = mulberry32(seedFromDate(dateKey) ^ 0xbeef);
  return { dateKey, questIds: drawQuests(rng), claimed: [] };
}

function loadQuests(): QuestState {
  const saved = readRecord(QUESTS_KEY);
  const today = rollQuests();
  if (saved.dateKey !== today.dateKey) return today;
  // Keep legitimate picks and claims, backfilling missing quests from today's seed.
  const kept = savedIds(
    saved.questIds,
    QUEST_POOL.map((quest) => quest.id),
  );
  const questIds = [...new Set([...kept, ...today.questIds])].slice(0, today.questIds.length);
  return { dateKey: today.dateKey, questIds, claimed: savedIds(saved.claimed, questIds) };
}

let quests = loadQuests();

function saveQuests(): void {
  writeLocal(QUESTS_KEY, JSON.stringify(quests));
}

export function getTodaysQuests(): { def: QuestDef; claimed: boolean }[] {
  quests = loadQuests();
  return quests.questIds
    .map((id) => QUEST_POOL.find((q) => q.id === id))
    .filter((q): q is QuestDef => !!q)
    .map((def) => ({ def, claimed: quests.claimed.includes(def.id) }));
}

/** Use the pilot's acknowledged inventory. A reconnect can happen after a
 * chest opens or a dive resolves, before this browser sees the ceremony. */
export function currentRun(): RunSummary {
  const me = world.with('isLocalPlayer').first;
  return {
    kills: uiState.kills,
    time: uiState.gameTime,
    level: uiState.level,
    creditsCollected: uiState.creditsCollected,
    chestsOpenedThisRun: me?.lastChest ?? 0,
    victory: uiState.isVictory,
    corruption: uiState.corruption,
    bestCombo: uiState.bestCombo,
    uplinks: uiState.uplinksSecured,
    rootkits: (me?.exploitSlots ?? []).filter(Boolean).length,
    evolved: (me?.weaponSlots ?? []).filter((w) => isEvolvedWeapon(w.weaponId)).length,
  };
}

export function onRunEnded(): void {
  const run = currentRun();
  quests = loadQuests();
  const earned = earnedQuests(quests.questIds, quests.claimed, run);
  uiState.questRewards = earned;
  if (earned.length) {
    quests.claimed.push(...earned.map((q) => q.id));
    const total = earned.reduce((sum, q) => sum + q.reward, 0);
    depositCredits(total);
  }
  saveQuests();

  // Daily run score: survival time + kills, with a victory bonus.
  if (uiState.isDailyRun) {
    const score = runScore(run.time, run.kills, run.victory);
    uiState.lastDailyScore = score;
    daily = loadDaily();
    // Finishing yesterday's run after UTC midnight must not spend today's attempt.
    if (daily.attempted) daily.score = score;
    if (score > daily.bestScore) daily.bestScore = score;
    saveDaily();
    uiState.isDailyRun = false;
  }
}
