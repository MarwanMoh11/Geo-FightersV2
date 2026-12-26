/**
 * Portal SDK glue (CrazyGames SDK v3) + portal-grade production hardening.
 *
 * Web game portals require SDK hooks so they can track loading, insert ads at
 * natural break points, celebrate wins, and sync saves across devices.
 * Everything in this module is a safe no-op outside a portal embed, so
 * local/self-hosted builds behave exactly as before.
 *
 * Boot contract: index.html loads src/boot.ts, which awaits `bootPortal()`
 * BEFORE importing the app. That ordering matters twice over:
 *   1. SITELOCK — a stolen build on a non-whitelisted host never starts.
 *   2. CLOUD SAVES — the SDK data module is hydrated into localStorage before
 *      any game module does its module-load localStorage reads, so a player
 *      switching devices on the portal resumes their real profile.
 *
 * Detection: the SDK is only injected when the game is served from (or framed
 * by) a CrazyGames domain, or when `?portal=crazygames` is passed — the latter
 * makes local QA testing possible (the SDK runs in its 'local' environment).
 */
import { allowsGameHost, frameHosts, isPortalFamily } from './portalHosts';
import { onStateChange } from './GameState';
import { isProfileEntry, readProfile } from './profileData';
import { isRecord, readLocal, storageAvailable, writeLocal } from './storage';
import { setAdMute, setPortalMute } from './audio';

interface AdCallbacks {
  adStarted?: () => void;
  adFinished?: () => void;
  adError?: (error: unknown) => void;
}

interface CrazyGamesSDK {
  init: () => Promise<void>;
  game: {
    loadingStart: () => void;
    loadingStop: () => void;
    gameplayStart: () => void;
    gameplayStop: () => void;
    happytime: () => void;
    settings?: { muteAudio?: boolean; disableChat?: boolean };
    addSettingsChangeListener?: (
      cb: (s: { muteAudio?: boolean; disableChat?: boolean }) => void,
    ) => void;
  };
  ad: {
    requestAd: (type: 'midgame' | 'rewarded', callbacks: AdCallbacks) => void;
    hasAdblock?: () => Promise<boolean>;
  };
  data?: {
    getItem: (key: string) => string | null;
    setItem: (key: string, value: string) => void;
    removeItem: (key: string) => void;
    clear: () => void;
  };
}

declare global {
  interface Window {
    CrazyGames?: { SDK: CrazyGamesSDK };
  }
}

let sdk: CrazyGamesSDK | null = null;
let initPromise: Promise<void> | null = null;
let adblocked = false;

// --- ENVIRONMENT DETECTION ---

function hostsInPlay() {
  const ancestors: string[] = [];
  if (window.self !== window.top) {
    try {
      ancestors.push(...Array.from(window.location.ancestorOrigins ?? []));
    } catch {
      // Parent origins may be unavailable in sandboxed frames.
    }
    if (!ancestors.length && document.referrer) ancestors.push(document.referrer);
  }
  return frameHosts(location.hostname, ancestors);
}

function isCrazyGamesEnvironment(): boolean {
  try {
    if (new URLSearchParams(window.location.search).get('portal') === 'crazygames') return true;
    return hostsInPlay().some(isPortalFamily);
  } catch {
    return false;
  }
}

/** True when running framed by any portal (or forced) — used to skip PWA/SW. */
export function isPortalEmbed(): boolean {
  try {
    return isCrazyGamesEnvironment() || window.self !== window.top;
  } catch {
    return true; // cross-origin frame access threw → we ARE framed
  }
}

// --- SITELOCK ---
// Portal CDNs may serve the files from a different host than the embedding page.
function sitelockPasses(): boolean {
  if (!location.hostname || location.protocol === 'file:') return true;
  return hostsInPlay().some((host) => allowsGameHost(host, import.meta.env.VITE_GAME_HOSTS));
}

function showSitelockScreen(): void {
  document.body.innerHTML =
    '<div style="position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;' +
    'justify-content:center;gap:12px;background:#040410;color:#36e6ff;' +
    'font-family:monospace;text-align:center;padding:24px">' +
    '<div style="font-size:1.4rem;font-weight:800;letter-spacing:.1em">GEOFIGHTERS</div>' +
    '<div style="color:#8892b0;font-size:.8rem;max-width:420px">This copy is not authorized ' +
    'to run on this site.<br/>Play GeoFighters for free on <b style="color:#fff">crazygames.com</b></div>' +
    '</div>';
}

// --- CLOUD SAVES (CrazyGames data module) ---
// Only profile fields travel between devices. Server overrides, reconnect
// tickets, device settings and the local sync marker stay on this device.
const SAVE_BLOB_KEY = 'geofighters_save_v1';
const SAVE_META_KEY = 'geo_save_synced_at';
let canMirror = false;

function hydrateSavesFromPortal(): void {
  if (!sdk?.data) return;
  try {
    const raw = sdk.data.getItem(SAVE_BLOB_KEY);
    // Never overwrite cloud progress if the SDK failed to read it.
    canMirror = true;
    if (!raw) return;
    const blob: unknown = JSON.parse(raw);
    if (!isRecord(blob) || !isRecord(blob.data)) return;
    const { savedAt } = blob;
    if (typeof savedAt !== 'number' || !Number.isSafeInteger(savedAt) || savedAt <= 0) return;
    const localAt = Number(readLocal(SAVE_META_KEY));
    if (Number.isSafeInteger(localAt) && savedAt <= localAt) return;
    let restored = false;
    for (const [key, value] of Object.entries(blob.data)) {
      if (!isProfileEntry(key, value)) continue;
      writeLocal(key, value);
      restored = true;
    }
    if (restored && storageAvailable()) writeLocal(SAVE_META_KEY, String(savedAt));
  } catch {
    /* corrupt blob / SDK unavailable — play on with local saves */
  }
}

function mirrorSavesToPortal(): void {
  if (!sdk?.data || !canMirror) return;
  try {
    const data = readProfile();
    if (!Object.keys(data).length) return;
    const savedAt = Date.now();
    sdk.data.setItem(SAVE_BLOB_KEY, JSON.stringify({ savedAt, data }));
    if (storageAvailable()) writeLocal(SAVE_META_KEY, String(savedAt));
  } catch {
    /* best-effort */
  }
}

// --- BOOT ---

function loadSdkScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://sdk.crazygames.com/crazygames-sdk-v3.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('CrazyGames SDK failed to load'));
    document.head.appendChild(script);
  });
}

/**
 * Portal-aware boot gate. Resolves `true` when the app may start (with the
 * SDK initialized and saves hydrated when on a portal), `false` when the
 * sitelock rejected the host. A hung SDK never blocks the game: init races a
 * timeout and the app starts without portal features.
 */
export function bootPortal(): Promise<boolean> {
  if (!sitelockPasses()) {
    showSitelockScreen();
    return Promise.resolve(false);
  }
  if (!isCrazyGamesEnvironment()) return Promise.resolve(true);

  let expired = false;
  const init = (async () => {
    await loadSdkScript();
    if (expired) return;
    const candidate = window.CrazyGames?.SDK;
    if (!candidate) throw new Error('CrazyGames SDK missing after script load');
    await candidate.init();
    // Once the app has started, late hydration would overwrite active progress.
    if (expired) return;
    sdk = candidate;
    sdk.game.loadingStart();
    hydrateSavesFromPortal();
    wireGameplayEvents();
    wirePortalSettings();
    void sdk.ad
      .hasAdblock?.()
      .then((blocked) => (adblocked = !!blocked))
      .catch(() => {});
  })().catch((e) => {
    console.warn('[Portal] SDK init failed, continuing without portal features:', e);
    sdk = null;
  });

  // 6s ceiling: a slow portal SDK must never keep players staring at a
  // dead loading screen.
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      expired = true;
      resolve();
    }, 6000);
  });
  initPromise = Promise.race([init, timeout]).finally(() => clearTimeout(timer));
  return initPromise.then(() => true);
}

/** Signal that loading finished (hides the portal's own loading overlay). */
export async function portalLoadingFinished(): Promise<void> {
  if (!initPromise) return;
  await initPromise;
  try {
    sdk?.game.loadingStop();
  } catch {
    /* best-effort */
  }
}

/** Map game state transitions onto the portal's gameplay/save lifecycle. */
function wireGameplayEvents(): void {
  onStateChange((newState, oldState) => {
    if (!sdk) return;
    try {
      if (newState === 'PLAYING') {
        sdk.game.gameplayStart();
      } else if (oldState === 'PLAYING') {
        sdk.game.gameplayStop();
      }

      if (newState === 'GAME_OVER') {
        // Victories get the portal's celebration effect. NOTE: the midgame ad
        // is NOT requested here — the game-over screen offers a rewarded
        // SECOND CHANCE first; the interstitial runs when the player taps
        // through (see GameOverModal), so the two never collide.
        // A static UIState import would read the local profile before hydration.
        void import('./UIState.svelte.ts')
          .then(({ uiState }) => {
            if (uiState.isVictory) sdk?.game.happytime();
          })
          .catch((err) => console.warn('[Portal] celebration failed:', err));
        mirrorSavesToPortal();
      } else if (oldState === 'PLAYING') {
        mirrorSavesToPortal(); // pause/menu exits checkpoint the profile too
      }
    } catch (e) {
      console.warn('[Portal] gameplay event failed:', e);
    }
  });

  // Tab hidden = last reliable moment to checkpoint on mobile.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) mirrorSavesToPortal();
  });
}

/** Honor portal-level settings (their mute toggle must beat in-game audio). */
function wirePortalSettings(): void {
  if (!sdk) return;
  const apply = (s?: { muteAudio?: boolean }) => setPortalMute(!!s?.muteAudio);
  try {
    apply(sdk.game.settings);
    sdk.game.addSettingsChangeListener?.(apply);
  } catch {
    /* settings API absent in this SDK build — nothing to honor */
  }
}

// --- ADS ---

// Portal ad guidance (see LAUNCH_PLAN Phase 5): interstitials only between
// runs, frequency-capped >=3 min apart. A player who dies repeatedly in
// quick succession (a rough early run, or just testing) must not get an ad
// on every single reboot tap — that's the "ad, then instantly another ad"
// spam the cap exists to prevent. Rewarded ads are exempt: the player
// explicitly opts in for a reward, so there's nothing to cap.
const MIDGAME_AD_COOLDOWN_MS = 3 * 60 * 1000;
let lastMidgameAdAt = 0;

// Every request settles once, including interrupted ads, repeated callbacks
// and a blocked SDK that never calls us back. Only completion earns a reward.
let adInFlight = false;
function requestAd(kind: 'midgame' | 'rewarded', success: () => void, fail: () => void) {
  if (!sdk || adInFlight) {
    fail();
    return;
  }
  adInFlight = true;
  let done = false;
  const finish = (paid: boolean) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    adInFlight = false;
    setAdMute(false);
    if (paid) success();
    else fail();
  };
  let timer = setTimeout(() => finish(false), 15000);
  try {
    sdk.ad.requestAd(kind, {
      adStarted: () => {
        if (done) return;
        setAdMute(true);
        clearTimeout(timer);
        timer = setTimeout(() => finish(false), 180000);
      },
      adFinished: () => finish(true),
      adError: () => finish(false),
    });
  } catch {
    finish(false);
  }
}

export function requestMidgameAd(onDone: () => void = () => {}): void {
  if (!sdk || Date.now() - lastMidgameAdAt < MIDGAME_AD_COOLDOWN_MS) {
    onDone();
    return;
  }
  lastMidgameAdAt = Date.now();
  requestAd('midgame', onDone, onDone);
}

export function isRewardedAvailable(): boolean {
  return !!sdk && !adblocked;
}

export function requestRewardedAd(onReward: () => void, onFail: () => void = () => {}): void {
  if (!isRewardedAvailable()) {
    onFail();
    return;
  }
  requestAd('rewarded', onReward, onFail);
}
