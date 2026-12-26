import type { UpgradeAssist } from './upgradeAssist';
// --- SETTINGS MANAGER ---
// Centralized settings with localStorage persistence

import { readRecord, savedNumber, writeLocal } from './storage';

export type ScoreSharing = 'off' | 'anonymous' | 'named';

export interface GameSettings {
  scoreSharing: ScoreSharing;
  // Audio
  masterVolume: number; // 0-100
  musicVolume: number; // 0-100
  sfxVolume: number; // 0-100
  musicEnabled: boolean;

  // Display
  reduceMotion: boolean;
  reduceFlashes: boolean;
  upgradeAssist: UpgradeAssist;
  cameraZoom: number;
  showFps: boolean;
  qualityLevel: 'auto' | 'low' | 'medium' | 'high';
  fpsLimit: 0 | 30 | 60; // 0 = uncapped (display refresh); 60 saves battery

  // Gameplay
  showDamageNumbers: boolean;
  joystickSensitivity: number; // 25-150
  invertControls: boolean; // Put the action buttons on the left. Steering starts anywhere.
}

const STORAGE_KEY = 'geofighters_settings';

const DEFAULT_SETTINGS: GameSettings = {
  scoreSharing: 'anonymous',
  // Audio
  masterVolume: 80,
  musicVolume: 60,
  sfxVolume: 80,
  musicEnabled: true,

  // Display
  reduceMotion: false,
  reduceFlashes: false,
  upgradeAssist: 'manual',
  cameraZoom: 100,
  showFps: false,
  // 'auto', not 'high'. detectTier() already reads cores/memory and picks a
  // sensible starting profile, but nothing reached it: every fresh player was
  // pinned to the most expensive tier — full-resolution bloom, antialiasing,
  // shadow maps — and, because the adaptive resolution scaler is only attached
  // in auto mode, with no safety net to claw the frame rate back. A 2-core
  // Chromebook ran the same settings as a desktop with a discrete GPU.
  // Anyone who wants the old behaviour can still pick "High" in Settings.
  qualityLevel: 'auto',
  fpsLimit: 0,

  // Gameplay
  showDamageNumbers: true,
  joystickSensitivity: 100,
  invertControls: false,
};

// Current settings in memory
let settings: GameSettings = { ...DEFAULT_SETTINGS };

// Settings change listeners
type SettingsListener = (settings: GameSettings) => void;
const listeners: SettingsListener[] = [];

/**
 * Load settings from localStorage
 */
export function loadSettings(): GameSettings {
  const saved = readRecord(STORAGE_KEY);
  settings = { ...DEFAULT_SETTINGS };
  for (const key of ['masterVolume', 'musicVolume', 'sfxVolume'] as const) {
    settings[key] = savedNumber(saved[key], settings[key], 0, 100);
  }
  settings.cameraZoom = savedNumber(saved.cameraZoom, settings.cameraZoom, 85, 120);
  settings.joystickSensitivity = savedNumber(
    saved.joystickSensitivity,
    settings.joystickSensitivity,
    25,
    150,
  );
  for (const key of [
    'musicEnabled',
    'reduceMotion',
    'reduceFlashes',
    'showFps',
    'showDamageNumbers',
    'invertControls',
  ] as const) {
    const value = saved[key];
    if (typeof value === 'boolean') settings[key] = value;
  }
  const { qualityLevel, fpsLimit, upgradeAssist, scoreSharing } = saved;
  if (scoreSharing === 'off' || scoreSharing === 'named') settings.scoreSharing = scoreSharing;
  if (upgradeAssist === 'owned' || upgradeAssist === 'all') settings.upgradeAssist = upgradeAssist;
  if (
    qualityLevel === 'auto' ||
    qualityLevel === 'low' ||
    qualityLevel === 'medium' ||
    qualityLevel === 'high'
  ) {
    settings.qualityLevel = qualityLevel;
  }
  if (fpsLimit === 0 || fpsLimit === 30 || fpsLimit === 60) settings.fpsLimit = fpsLimit;
  return settings;
}

/**
 * Save settings to localStorage
 */
export function saveSettings(): void {
  writeLocal(STORAGE_KEY, JSON.stringify(settings));
}

/**
 * Get current settings
 */
export function getSettings(): GameSettings {
  return { ...settings };
}

/**
 * Update a single setting
 */
export function setSetting<K extends keyof GameSettings>(key: K, value: GameSettings[K]): void {
  settings[key] = value;
  saveSettings();
  notifyListeners();
}

/**
 * Update multiple settings at once
 */
export function updateSettings(updates: Partial<GameSettings>): void {
  settings = { ...settings, ...updates };
  saveSettings();
  notifyListeners();
}

/**
 * Reset all settings to defaults
 */
export function resetSettings(): void {
  // A graphics or audio reset should never opt a pilot back into sharing.
  settings = { ...DEFAULT_SETTINGS, scoreSharing: settings.scoreSharing };
  saveSettings();
  notifyListeners();
}

/**
 * Subscribe to settings changes
 */
export function onSettingsChange(listener: SettingsListener): () => void {
  listeners.push(listener);
  return () => {
    const index = listeners.indexOf(listener);
    if (index > -1) {
      listeners.splice(index, 1);
    }
  };
}

/**
 * Notify all listeners of settings change
 */
function notifyListeners(): void {
  for (const listener of listeners) {
    listener(getSettings());
  }
}

// --- CONVENIENCE GETTERS ---

export function getMasterVolume(): number {
  return settings.masterVolume / 100;
}

export function getMusicVolume(): number {
  return (settings.musicVolume / 100) * getMasterVolume();
}

export function getSFXVolume(): number {
  return (settings.sfxVolume / 100) * getMasterVolume();
}

export function isMusicEnabled(): boolean {
  return settings.musicEnabled;
}

const reducedMotion =
  typeof window !== 'undefined'
    ? window.matchMedia?.('(prefers-reduced-motion: reduce)')
    : undefined;
export function isMotionReduced() {
  return settings.reduceMotion || !!reducedMotion?.matches;
}
export function areFlashesReduced() {
  return settings.reduceFlashes;
}
export function getUpgradeAssist() {
  return settings.upgradeAssist;
}
export function getCameraZoom() {
  return settings.cameraZoom / 100;
}

export function shouldShowFps(): boolean {
  return settings.showFps;
}

/** Frame cap in fps; 0 = uncapped. Read per-frame — no cloning. */
export function getQualityLevel() {
  return settings.qualityLevel;
}
export function getFpsLimit(): number {
  return settings.fpsLimit;
}

export function shouldShowDamageNumbers(): boolean {
  return settings.showDamageNumbers;
}

export function getJoystickSensitivity(): number {
  return settings.joystickSensitivity / 100;
}

export function areControlsInverted(): boolean {
  return settings.invertControls;
}

// Initialize on module load
loadSettings();
