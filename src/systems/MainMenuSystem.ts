// --- MAIN MENU SYSTEM ---
// Handles menu navigation, settings UI, and pause functionality

import { getGameState, setGameState, onStateChange } from '../core/GameState';
import type { GameStateType } from '../core/GameState';
import type { GameSettings } from '../core/SettingsManager';
import { getSettings, loadSettings, onSettingsChange } from '../core/SettingsManager';
import {
  setMasterGain,
  setMusicGain,
  setSFXGain,
  resumeMusic,
  setMusicDucked,
  setMusicUserEnabled,
} from '../core/audio';

import { uiState } from '../core/UIState.svelte.ts';

import { controlsEnabled, resetInput } from './InputSystem';

function handleStateChange(newState: GameStateType) {
  uiState.gameState = newState;
  resetInput();
  if (newState === 'PLAYING' && getSettings().musicEnabled) resumeMusic();
  setMusicDucked(newState === 'PAUSED');
}

function handlePause(e: KeyboardEvent) {
  if (
    e.defaultPrevented ||
    e.repeat ||
    e.ctrlKey ||
    e.altKey ||
    e.metaKey ||
    (e.code !== 'Escape' && e.code !== 'KeyP')
  )
    return;
  if (
    e.target instanceof HTMLElement &&
    e.target.closest('input,textarea,select,[contenteditable=true]')
  )
    return;
  if (
    uiState.dive ||
    uiState.breach ||
    uiState.showHowTo ||
    uiState.showSettings ||
    uiState.networkRecovery
  )
    return;
  if (getGameState() === 'PAUSED') setGameState('PLAYING');
  else if (controlsEnabled()) setGameState('PAUSED');
  else return;
  e.preventDefault();
}

function initMainMenuSystem() {
  applySettingsToGame(loadSettings());
  window.addEventListener('keydown', handlePause);
  onSettingsChange(applySettingsToGame);
  onStateChange(handleStateChange);
  handleStateChange(getGameState());
}

function applySettingsToGame(settings: GameSettings): void {
  // Apply volume settings
  setMasterGain(settings.masterVolume / 100);
  setMusicGain(settings.musicVolume / 100);
  setSFXGain(settings.sfxVolume / 100);
  setMusicUserEnabled(settings.musicEnabled);

  document.documentElement.toggleAttribute('data-reduce-motion', settings.reduceMotion);
  document.documentElement.toggleAttribute('data-reduce-flashes', settings.reduceFlashes);

  // Apply control layout
  document.body.classList.toggle('inverted-controls', settings.invertControls);

  // Sync showFps setting to uiState
  uiState.showFps = settings.showFps;
}

// --- FPS TRACKING ---
let frameCount = 0;
let lastFpsUpdate = 0;

/**
 * Update the FPS counter with the latest frame timestamp.
 *
 * @param {number} currentTime - current performance.now() timestamp in ms
 * @returns {void}
 */
export function updateFPS(currentTime: number): void {
  frameCount++;

  if (currentTime - lastFpsUpdate >= 1000) {
    uiState.fps = Math.round((1000 * frameCount) / (currentTime - lastFpsUpdate));
    frameCount = 0;
    lastFpsUpdate = currentTime;
  }
}

// Initialize on module load
initMainMenuSystem();
