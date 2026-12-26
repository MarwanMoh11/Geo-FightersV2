/* Vite stamps one complete, immutable offline release into this worker. */
const ROOT = new URL(self.registration.scope);
const INDEX = new URL('index.html', ROOT);
const PREFIX = `geofighters:${encodeURIComponent(ROOT.href)}:`;
const CACHE = PREFIX + '__BUILD_ID__';
const FILES = ['__PRECACHE_ASSETS__'];
const ASSETS = new Set(FILES.map((path) => new URL(path, ROOT).href));

function isGamePage(url) {
  return (
    url.origin === ROOT.origin &&
    (url.pathname === ROOT.pathname || url.pathname === INDEX.pathname)
  );
}

self.addEventListener('install', (event) => {
  // addAll is atomic. A missing chunk leaves the currently working version
  // in charge. Never activate an update in the middle of a run.
  const requests = [...ASSETS].map(
    (url) =>
      new Request(url, {
        mode: 'same-origin',
        cache: 'no-cache',
      }),
  );
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(requests)));
});

// The 1.0 worker used a build timestamp without an application scope.
// Match both shell URLs before reclaiming its cache pair on a shared origin.
async function retireLegacyShells(keys) {
  for (const name of keys) {
    if (!/^geofighters-1\.0\.0-[a-z0-9]+-shell$/.test(name)) continue;
    const shell = await caches.open(name);
    if (!(await shell.match(ROOT.href)) || !(await shell.match(INDEX.href))) continue;
    const runtime = name.slice(0, -5) + 'runtime';
    if (keys.includes(runtime)) {
      const entries = await (await caches.open(runtime)).keys();
      if (entries.some((entry) => !entry.url.startsWith(ROOT.href))) continue;
      await caches.delete(runtime);
    }
    await caches.delete(name);
  }
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(PREFIX) && key !== CACHE)
          .map((key) => caches.delete(key)),
      );
      // An inaccessible old cache should never prevent a fresh installation.
      await retireLegacyShells(keys).catch(() => {});
      await self.clients.claim();
    })(),
  );
});

// Only the menu asks for an immediate update. Keep the old release available
// if a second window might still be playing it.
self.addEventListener('message', (event) => {
  const source = event.source;
  if (event.data !== 'SKIP_WAITING' || !source?.url || !isGamePage(new URL(source.url))) return;
  event.waitUntil(
    (async () => {
      const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (tabs.some((tab) => tab.id !== source.id && isGamePage(new URL(tab.url)))) {
        source.postMessage('UPDATE_BLOCKED');
        return;
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // Launch parameters (install source, party codes) belong to the page, never
  // the cache key. All other requests must match a build asset exactly.
  const page = request.mode === 'navigate' && isGamePage(url);
  const key = page ? ROOT.href : url.href;
  if (!ASSETS.has(key) || (!page && key === ROOT.href)) return;
  event.respondWith(
    caches
      .open(CACHE)
      .then((cache) => cache.match(key))
      .catch(() => undefined)
      .then((hit) => hit || fetch(request)),
  );
});
