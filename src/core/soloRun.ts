import type { Scene } from 'three';
import { uiState, showToast } from './UIState.svelte';
import { setGameState, onStateChange } from './GameState';
import { MAX_MODE, TEST_MODE } from './debug';
import { captureArena, applyArena, adoptArena, resetArenaNetwork } from './net/arena';
import { capturePlayers, applyPlayers } from './net/players';
import { parseLoadout } from './loadout';
import { resetRun } from './runReset';
import { world } from './world';
import { SOLO_KEY, encodeSolo, decodeSolo, type SavedArena } from './soloCheckpoint';
import { getCharacter } from './CharacterRegistry';
import { ARENAS } from './LevelData';
import { UISystem } from '../systems/UISystem';

const INTERVAL = 20;
let active = false;
let nextAt = 0;
let owner = '';
let lastWrite: string | null = null;
let pending: SavedArena | null = null;

function read() {
  try {
    return window.localStorage.getItem(SOLO_KEY);
  } catch {
    return null;
  }
}
function newOwner() {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}
/** Compare before every write. A stale page cannot overwrite a run that
 * has been continued, replaced or finished in another tab. */
function replace(previous: string | null, next: string | null) {
  try {
    const storage = window.localStorage;
    if (storage.getItem(SOLO_KEY) !== previous) return false;
    if (next === null) storage.removeItem(SOLO_KEY);
    else storage.setItem(SOLO_KEY, next);
    return storage.getItem(SOLO_KEY) === next;
  } catch {
    return false;
  }
}
export function savedSolo() {
  const raw = read();
  const state = decodeSolo(raw);
  if (!state || !parseLoadout(state.players[0].build)?.protocol || !raw) return null;
  const pilot = state.players[0];
  return {
    token: raw.slice(0, raw.indexOf('.', raw.indexOf('.') + 1)),
    time: state.gameTime,
    level: pilot.l,
    health: Math.ceil(pilot.h),
    maxHealth: pilot.m,
    fighter: getCharacter(pilot.ch).name,
    arena: ARENAS[state.solo.arena].name,
    corruption: state.solo.corruption,
    endless: state.solo.endless,
    savedAt: state.solo.savedAt,
  };
}

/** Confirm exactly the checkpoint the player saw, even after a tab switch. */
export function chooseSolo(token: string, resume: boolean): boolean {
  if (uiState.gameState !== 'MENU' || uiState.isMultiplayer || !uiState.engineReady) return false;
  const raw = read();
  if (!raw?.startsWith(token + '.')) return false;
  if (!resume) return replace(raw, null);
  const state = decodeSolo(raw);
  if (!state || !parseLoadout(state.players[0].build)?.protocol) return false;
  owner = newOwner();
  const claimed = owner + raw.slice(raw.indexOf('.'));
  if (!replace(raw, claimed)) return false;
  lastWrite = claimed;
  pending = state;
  uiState.selectedCharacter = state.players[0].ch;
  uiState.arenaId = state.solo.arena;
  uiState.corruption = state.solo.corruption;
  uiState.isHost = false;
  setGameState('PLAYING');
  return true;
}

function safeToSave() {
  return (
    active &&
    !uiState.isMultiplayer &&
    !uiState.isDailyRun &&
    !uiState.isGameOver &&
    (uiState.gameState === 'PLAYING' || uiState.gameState === 'PAUSED') &&
    !!uiState.activeProtocolId &&
    !uiState.showOnboarding &&
    !uiState.showUpgrade &&
    !uiState.showChestCeremony &&
    !uiState.showSecondChance &&
    !uiState.showVictoryChoice &&
    !uiState.breach &&
    !uiState.dive &&
    !uiState.exploitTutorial
  );
}

function saveNow(verify = false) {
  if (!safeToSave()) return false;
  try {
    const p = world.with('isLocalPlayer').first;
    if (!p?.health || p.health.current <= 0 || p.pendingChest || p.isDiving) return false;
    const players = capturePlayers(true);
    if (
      players.length !== 1 ||
      players[0].c !== 'local' ||
      !parseLoadout(players[0].build)?.protocol
    )
      return false;
    players[0].n = 'PILOT';
    const frame: SavedArena = {
      ...captureArena(1, 0, players, true),
      solo: {
        arena: uiState.arenaId,
        corruption: uiState.corruption,
        savedAt: Date.now(),
        endless: uiState.endlessMode,
        secondChanceUsed: uiState.secondChanceUsed,
        rerolls: uiState.runRerolls,
        skips: uiState.runSkips,
        banishes: uiState.runBanishes,
        banned: uiState.bannedUpgradeIds,
        uplinks: uiState.uplinksSecured,
        unlocks: uiState.unlocksThisRun,
      },
    };
    const next = encodeSolo(frame, owner);
    if (verify && !decodeSolo(next)) return false;
    if (!replace(lastWrite, next)) return false;
    lastWrite = next;
    nextAt = uiState.gameTime + INTERVAL;
    return true;
  } catch {
    // Profile storage or an unsupported arena should never stop the game.
    return false;
  }
}

export function tickSoloSave() {
  if (!active || uiState.gameTime < nextAt || !safeToSave()) return;
  // A denied write must not retry a full encode on every frame.
  if (!saveNow()) nextAt = uiState.gameTime + INTERVAL;
}

function detach(clear: boolean) {
  if (clear && lastWrite) replace(lastWrite, null);
  lastWrite = null;
  pending = null;
  active = false;
  owner = '';
}

export function saveAndQuit() {
  if (uiState.gameState !== 'PAUSED' || !saveNow(true)) return false;
  detach(false);
  resetRun();
  return true;
}

function restore(scene: Scene, state: SavedArena) {
  const extra = state.solo;
  uiState.showOnboarding = false;
  uiState.showProtocolChoice = false;
  uiState.showProtocolTip = false;
  uiState.protocolChoices = [];
  uiState.endlessMode = extra.endless;
  uiState.secondChanceUsed = extra.secondChanceUsed;
  uiState.runRerolls = extra.rerolls;
  uiState.runSkips = extra.skips;
  uiState.runBanishes = extra.banishes;
  uiState.bannedUpgradeIds = extra.banned;
  uiState.unlocksThisRun = extra.unlocks;
  resetArenaNetwork();
  applyPlayers(state.players, true);
  applyArena(state, scene, true);
  adoptArena();
  uiState.uplinksSecured = extra.uplinks;
  uiState.callout = '';
  UISystem();
  nextAt = state.gameTime + INTERVAL;
}

/** Install after the normal MENU → PLAYING initializer. It creates the
 * correct map, fighter and scene resources before we apply a checkpoint. */
export function installSoloRecovery(scene: Scene) {
  if (MAX_MODE || TEST_MODE) return;
  onStateChange((state, old) => {
    if (state === 'MENU' || state === 'GAME_OVER') {
      if (active) detach(true);
      return;
    }
    if (state === 'PAUSED') {
      if (active) saveNow();
      return;
    }
    if (state !== 'PLAYING' || old !== 'MENU' || uiState.isMultiplayer || uiState.isDailyRun)
      return;
    if (pending) {
      const saved = pending;
      pending = null;
      active = true;
      try {
        restore(scene, saved);
      } catch {
        detach(true);
        resetArenaNetwork();
        resetRun();
        showToast('This checkpoint could not be restored. Your profile is unchanged.');
      }
      return;
    }
    const oldSlot = read();
    if (oldSlot) {
      if (savedSolo()) return;
      replace(oldSlot, null);
    }
    resetArenaNetwork();
    owner = newOwner();
    nextAt = 10;
    active = true;
  });
  window.addEventListener('pagehide', () => {
    if (active && uiState.gameState === 'PLAYING') saveNow();
  });
  // A bfcache page can be restored after a different tab has finished the run.
  function checkSlot() {
    const current = read();
    if (!active || lastWrite === current) return;
    detach(false);
    resetRun();
    showToast('Your solo save changed in another tab.');
  }
  window.addEventListener('pageshow', checkSlot);
  window.addEventListener('storage', (e) => {
    if (e.key === SOLO_KEY || e.key === null) checkSlot();
  });
}
