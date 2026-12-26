import { getSettings } from './SettingsManager';
import { runScore } from '../../shared/scoring.js';
import { CHARACTER_IDS } from '../../shared/protocol.js';
/**
 * Global leaderboard client. Talks to the same server the co-op signaling uses
 * (HF Space in production) over plain HTTP, so it works in solo runs too — the
 * player never needs to be in a multiplayer session to post or view scores.
 */

import { getServerBaseUrl } from './net/party';
import { DEBUG, TEST_MODE, MAX_MODE } from './debug';
import { uiState } from './UIState.svelte';

export interface LeaderboardEntry {
  name: string;
  time: number; // seconds survived
  level: number;
  kills: number;
  score: number;
  character: string;
  victory: boolean;
  ts: number;
}

// Don't post throwaway runs (menu fiddling, instant deaths).
const MIN_SUBMIT_TIME = 30;
let submittedThisSession = false;
let generation = 0;

/** New run started (no-reload restart): allow the next result to submit. */
export function resetRunSubmission(): void {
  generation++;
  submittedThisSession = false;
  uiState.lastRunRank = 0;
  uiState.lastRunRankTotal = 0;
}

/** POST the just-finished run. Fire-and-forget; records rank in uiState. */
export function submitRunToLeaderboard(): void {
  if (submittedThisSession || DEBUG || TEST_MODE || MAX_MODE) return;
  const { scoreSharing } = getSettings();
  if (scoreSharing === 'off') return;
  const run = generation;
  let base: string;
  try {
    base = getServerBaseUrl();
  } catch {
    return;
  }
  if ((uiState.gameTime || 0) < MIN_SUBMIT_TIME) return;
  submittedThisSession = true;

  const entry = {
    name: scoreSharing === 'named' && uiState.playerName ? uiState.playerName : 'ANON',
    time: Math.floor(uiState.gameTime || 0),
    level: uiState.level || 1,
    kills: uiState.kills || 0,
    character: uiState.selectedCharacter || 'cypher',
    victory: !!uiState.isVictory,
  };

  fetch(`${base}/leaderboard`, {
    method: 'POST',
    signal: AbortSignal.timeout?.(12000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
  })
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (generation === run && data && typeof data.rank === 'number') {
        uiState.lastRunRank = data.rank;
        uiState.lastRunRankTotal = data.total || 0;
      }
    })
    .catch(() => {
      /* offline / server asleep — silently skip, the run still counts locally */
    });
}

// An unreachable board should offer a retry. A reachable, empty one invites
// the first run. Validate rows before passing display names to the UI.
export async function fetchLeaderboard(limit = 25): Promise<LeaderboardEntry[]> {
  const response = await fetch(getServerBaseUrl() + '/leaderboard?limit=' + limit, {
    signal: AbortSignal.timeout?.(12000),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('Leaderboard unavailable');
  const data = await response.json();
  if (!Array.isArray(data?.entries)) throw new Error('Invalid leaderboard');
  return data.entries
    .filter(
      (row: LeaderboardEntry) =>
        row &&
        typeof row.name === 'string' &&
        row.name.length <= 32 &&
        Number.isFinite(row.time) &&
        row.time >= 0 &&
        Number.isSafeInteger(row.kills) &&
        row.kills >= 0 &&
        Number.isSafeInteger(row.level) &&
        row.level > 0 &&
        CHARACTER_IDS.includes(row.character) &&
        typeof row.victory === 'boolean' &&
        Number.isFinite(row.ts),
    )
    .slice(0, limit)
    .map((row: LeaderboardEntry) => ({
      ...row,
      score: runScore(row.time, row.kills, row.victory),
    }));
}
