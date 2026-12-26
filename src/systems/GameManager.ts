import { saveRunRecord, type RunRecord } from '../core/runHistory';
import { runScore } from '../../shared/scoring.js';
import { world } from '../core/world';
import { setGameState } from '../core/GameState';
import { broadcastGameEvent } from '../core/network';
import { uiState, announce } from '../core/UIState.svelte.ts';
import { stopMusic, playExplosion, playGameOver, playVictory, playLevelUp } from '../core/audio';
import { recordRunEnd, bankRunCredits } from '../core/ProgressManager';
import { onRunEnded } from '../core/DailyManager';
import { submitRunToLeaderboard } from '../core/leaderboard';
import { isRewardedAvailable } from '../core/portal';
import { getGameTime } from './ChestSystem';
import { clearResumeTicket } from '../core/net/party';
import { capturePlayers } from '../core/net/players';
import { resetBreachDiveSystem } from './BreachDiveSystem';
import { resetUpgradeState } from './UpgradeSystem';

export let isGameOver = false;
export let isVictory = false;

/** Clear the end-of-run flags so a fresh run can start without a page reload. */
export function resetGameFlags(): void {
  isGameOver = false;
  isVictory = false;
}

function captureFinalStats() {
  const player = world.with('isLocalPlayer', 'level', 'score').first;
  uiState.level = player?.level || uiState.level;
  uiState.kills = player?.kills ?? uiState.kills;
  if (!uiState.isMultiplayer || uiState.isHost) uiState.gameTime = getGameTime();
  uiState.score = runScore(uiState.gameTime, uiState.kills, isVictory);
  if (player) player.score = uiState.score;
}

/**
 * Death gate. On portal builds a solo player gets ONE rewarded-ad revive per
 * run, offered at the moment of death — BEFORE any of triggerGameOver's
 * bookkeeping (run stats, dailies, leaderboard submit), so a revived run is
 * never double-counted. The world freezes while the offer is up (main loop
 * gates on showSecondChance). Co-op has its own ghost/revive system and the
 * host ends the run for everyone, so the offer is solo-only.
 */
export function offerSecondChanceOrEnd(): void {
  if (isGameOver || isVictory) return;
  if (
    !uiState.isMultiplayer &&
    !uiState.secondChanceUsed &&
    !uiState.showSecondChance &&
    isRewardedAvailable()
  ) {
    uiState.showSecondChance = true;
    return;
  }
  triggerGameOver();
}

/** Rewarded ad completed: bring the player back and make it survivable. */
export function reviveSecondChance(): void {
  uiState.showSecondChance = false;
  uiState.secondChanceUsed = true;

  const player = world.with('isLocalPlayer', 'health', 'position').first;
  if (!player || !player.health) {
    triggerGameOver();
    return;
  }
  player.health.current = Math.ceil(player.health.max * 0.5);
  player.downedBy = undefined;
  player.invulnTimer = 3.0; // breathing room while the horde re-converges
  uiState.health = { current: player.health.current, max: player.health.max };

  // Shockwave the pile that killed them: hard knockback + stun in a wide
  // ring (no kills — no XP/credit bookkeeping to double-count).
  for (const enemy of world.with('isEnemy', 'position', 'velocity')) {
    const dx = enemy.position.x - player.position.x;
    const dz = enemy.position.z - player.position.z;
    const distSq = dx * dx + dz * dz;
    if (distSq > 625 || distSq < 1e-6) continue; // 25u radius
    const dist = Math.sqrt(distSq);
    const force = 24 * (1 - dist / 25) + 8;
    enemy.velocity.x += (dx / dist) * force;
    enemy.velocity.z += (dz / dist) * force;
    enemy.stunTimer = Math.max(enemy.stunTimer || 0, 2.0);
  }

  playExplosion();
  playLevelUp();
  announce('SECOND CHANCE — BACK ONLINE');
}

/**
 * Belt-and-suspenders death watchdog (runs each frame in solo): a 0-HP player
 * must never keep playing. The collision paths already call
 * offerSecondChanceOrEnd at the killing blow; this catches any exotic HP sink
 * that bypasses them so a "dead but still running" run is impossible.
 */
export function SoloDeathWatchdog(): void {
  if (isGameOver || isVictory || uiState.isMultiplayer || uiState.showSecondChance) return;
  const player = world.with('isLocalPlayer', 'health').first;
  if (player?.health && player.health.current <= 0) offerSecondChanceOrEnd();
}

/** Rewarded ad declined or failed: the death stands. */
export function declineSecondChance(): void {
  uiState.showSecondChance = false;
  uiState.secondChanceUsed = true;
  triggerGameOver();
}

/** Read the final local loadout before the party leaves or daily mode resets.
 * Copy the slots so the next run cannot modify the displayed report. */
function recordLoadout() {
  const p = world.with('isLocalPlayer').first;
  if (!p) return;
  const report: RunRecord = {
    at: Date.now(),
    fighter: p.character ?? uiState.selectedCharacter,
    mode: uiState.isMultiplayer
      ? 'coop'
      : uiState.isDailyRun
        ? 'daily'
        : uiState.endlessMode
          ? 'endless'
          : 'solo',
    arena: uiState.isDailyRun ? 'pit' : uiState.arenaId,
    corruption: uiState.corruption,
    victory: isVictory,
    cause: p.health && p.health.current <= 0 ? p.downedBy : undefined,
    time: Math.floor(uiState.gameTime),
    score: uiState.score,
    level: uiState.level,
    kills: uiState.kills,
    combo: p.bestCombo ?? uiState.bestCombo,
    damage: Math.round(p.runDamage ?? 0),
    protocol: uiState.activeProtocolId,
    weapons: (p.weaponSlots ?? []).map(({ weaponId, level }) => ({ weaponId, level })),
    passives: (p.passiveSlots ?? []).map(({ passiveId, level }) => ({ passiveId, level })),
    exploits: (p.exploitSlots ?? []).flatMap((e) => (e ? [e.id] : [])),
  };
  uiState.lastRun = report;
  saveRunRecord(report);
}

/** One settlement path for extraction, death, a party result, and a recovered
 * result. No payout is committed until the player actually leaves the arena. */
export function finishRun(won: boolean) {
  if (isGameOver) return;
  isGameOver = true;
  isVictory = won;
  uiState.isVictory = won;
  captureFinalStats();
  if (uiState.isMultiplayer) {
    clearResumeTicket();
    if (uiState.isHost)
      broadcastGameEvent(won ? 'victory' : 'game-over', {
        time: uiState.gameTime,
        players: capturePlayers(true),
      });
  }
  uiState.isGameOver = true;
  uiState.showVictoryChoice =
    uiState.showSecondChance =
    uiState.showChestCeremony =
    uiState.showProtocolChoice =
      false;
  uiState.showGrimoire = uiState.showRecords = uiState.showSettings = uiState.showHowTo = false;
  uiState.exploitTutorial = null;
  uiState.breach = null;
  uiState.breachPrompt = null;
  if (uiState.dive) resetBreachDiveSystem();
  resetUpgradeState();
  recordRunEnd(uiState.gameTime, uiState.level, won);
  uiState.lastPayout = bankRunCredits(uiState.gameTime, uiState.level, won);
  recordLoadout();
  onRunEnded();
  submitRunToLeaderboard();
  if (!won) {
    playExplosion();
    stopMusic();
    playGameOver();
  } else if (uiState.isMultiplayer) playVictory();
  setGameState('GAME_OVER');
}

export function triggerGameOver() {
  if (uiState.isMultiplayer && !uiState.isHost) return;
  finishRun(uiState.endlessMode);
}

export function triggerVictory() {
  if (isGameOver || uiState.showVictoryChoice || uiState.endlessMode) return;
  if (uiState.isMultiplayer) {
    if (uiState.isHost) finishRun(true);
    return;
  }
  captureFinalStats();
  playVictory();
  uiState.showVictoryChoice = true;
}

export function resolveVictoryChoice(stay: boolean) {
  if (!uiState.showVictoryChoice || isGameOver) return;
  uiState.showVictoryChoice = false;
  if (stay) {
    uiState.endlessMode = true;
    announce('ENDLESS MODE — SURVIVE');
  } else finishRun(true);
}
