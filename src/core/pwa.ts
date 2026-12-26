/**
 * PWA glue: registers the service worker and brokers the install prompt so the
 * UI can offer an "Install" button at the right moment.
 */
import { showToast, uiState } from './UIState.svelte.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let waitingWorker: ServiceWorker | null = null;
let updateRequested = false;

/** Are we running as an installed/standalone app? */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.matchMedia?.('(display-mode: fullscreen)').matches ||
    // iOS Safari
    (window.navigator as { standalone?: boolean }).standalone === true
  );
}

/** Trigger the native install prompt (no-op if unavailable). */
export async function promptInstall(): Promise<boolean> {
  if (!deferredPrompt) return false;
  const evt = deferredPrompt;
  deferredPrompt = null;
  uiState.canInstall = false;
  try {
    await evt.prompt();
    const choice = await evt.userChoice;
    return choice.outcome === 'accepted';
  } catch {
    return false;
  }
}

export function canApplyUpdate(): boolean {
  return (
    uiState.gameState === 'MENU' &&
    uiState.networkStatus === 'disconnected' &&
    !uiState.isMultiplayer
  );
}

/** Only an explicit menu action can reload this tab. */
export function applyUpdate() {
  if (!canApplyUpdate() || !uiState.needsRefresh || updateRequested) return;
  if (!waitingWorker || waitingWorker.state !== 'installed') {
    window.location.reload();
    return;
  }
  updateRequested = true;
  waitingWorker.postMessage('SKIP_WAITING');
}

async function registerWorker() {
  const workers = navigator.serviceWorker;
  const script = new URL(import.meta.env.BASE_URL + 'sw.js', document.baseURI);
  const controlled = () => workers.controller?.scriptURL === script.href;
  let hadController = controlled();

  // clients.claim() also fires on the first install and in other tabs.
  workers.addEventListener('controllerchange', () => {
    if (!controlled()) return;
    waitingWorker = null;
    if (updateRequested && canApplyUpdate()) window.location.reload();
    else if (hadController) uiState.needsRefresh = true;
    updateRequested = false;
    hadController = true;
  });
  workers.addEventListener('message', (event) => {
    if (event.source !== waitingWorker || event.data !== 'UPDATE_BLOCKED') return;
    updateRequested = false;
    showToast('Close other GeoFighters tabs before updating.');
  });

  const registration = await workers.register(script, { updateViaCache: 'none' });
  function watchUpdate() {
    const worker = registration.waiting ?? registration.installing;
    if (!worker) return;
    function checkState() {
      if (worker?.state === 'installed' && registration.active && registration.active !== worker) {
        waitingWorker = worker;
        uiState.needsRefresh = true;
      }
    }
    worker.addEventListener('statechange', checkState);
    checkState();
  }
  registration.addEventListener('updatefound', watchUpdate);
  watchUpdate();

  // Installed apps can resume without a navigation. Avoid competing with
  // gameplay or party traffic when checking for a newer release.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && canApplyUpdate()) void registration.update().catch(() => {});
  });
}

/** True when the game runs inside an iframe (e.g. embedded on a game portal). */
function isEmbedded(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true; // cross-origin parent → definitely embedded
  }
}

export function initPWA() {
  if (typeof window === 'undefined') return;

  // Portals embed the game in a cross-origin iframe where install prompts
  // never fire and a service worker would fight the portal's own caching —
  // skip the whole PWA layer there.
  if (isEmbedded()) return;

  uiState.isStandalone = isStandalone();

  window.addEventListener('beforeinstallprompt', (e) => {
    // Stop Chrome's mini-infobar; we surface our own button instead.
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    uiState.canInstall = !uiState.isStandalone;
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    uiState.canInstall = false;
    uiState.isStandalone = true;
  });

  // Keep standalone flag fresh if the display mode changes at runtime.
  window.matchMedia?.('(display-mode: standalone)').addEventListener?.('change', (e) => {
    uiState.isStandalone = e.matches;
    if (e.matches) uiState.canInstall = false;
  });

  // Register the service worker (production only — avoids caching the dev server).
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    const register = () => void registerWorker().catch(() => {});
    // The dynamic game import may settle after the window's load event.
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });
  }
}
