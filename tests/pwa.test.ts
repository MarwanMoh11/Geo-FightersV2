import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { shareImageUrl, stampServiceWorker } from '../vite.config.ts';

const origin = 'https://arcade.example/';
const project = origin + 'Geo-FightersV2/';

test('the installed app identity and start URL stay inside the deployment path', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'),
  );
  for (const scope of [origin, project]) {
    const file = new URL('manifest.webmanifest', scope);
    const start = new URL(manifest.start_url, file);
    // A manifest id is relative to the origin, unlike the launch URL.
    const id = manifest.id === undefined ? start : new URL(manifest.id, start.origin);
    assert.equal(id.href, scope);
    assert.equal(start.href, scope);
    assert.equal(new URL(manifest.scope, file).href, scope);
  }
});
const assets = [
  'assets/main.js',
  'assets/lazy.js',
  'assets/lazy.css',
  'assets/font.woff2',
  'assets/game.wasm',
];
const files = [
  ...assets,
  'index.html',
  'manifest.webmanifest',
  'licenses.txt',
  'favicon.svg',
  'icons/app.png',
  'textures/game/tile.jpg',
];

// Exercise the actual Vite stamp and the emitted worker, without building the
// entire game or requiring Chrome in the unit-test job.
function release(version = 'A') {
  const dir = mkdtempSync(join(tmpdir(), 'geofighters-offline-'));
  try {
    for (const name of files) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), name === 'assets/lazy.css' ? version : name);
    }
    const worker = join(dir, 'sw.js');
    writeFileSync(worker, readFileSync(new URL('../public/sw.js', import.meta.url)));
    stampServiceWorker(dir, [...assets, 'assets/dev.map', 'index.html']);
    return readFileSync(worker, 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

type Tab = { id: string; url: string; postMessage?: (message: string) => void };
function worker(scope: string, source: string, caches = new Map<string, Set<string>>()) {
  const listeners = new Map<string, (event: object) => void>();
  const tabs: Tab[] = [];
  let skipped = false;
  runInNewContext(source, {
    URL,
    Request,
    self: {
      registration: { scope },
      clients: { claim() {}, matchAll: () => tabs },
      skipWaiting() {
        skipped = true;
      },
      addEventListener: (key: string, callback: (event: object) => void) =>
        listeners.set(key, callback),
    },
    caches: {
      keys: () => [...caches.keys()],
      delete: (key: string) => caches.delete(key),
      open: async (key: string) => {
        const items = caches.get(key) ?? new Set<string>();
        caches.set(key, items);
        return {
          addAll: (requests: Request[]) => requests.forEach((request) => items.add(request.url)),
          match: (url: string) => (items.has(url) ? url : undefined),
          keys: () => [...items].map((url) => ({ url })),
        };
      },
    },
  });
  function emit(event: string, props = {}) {
    let value: Promise<unknown> | undefined;
    const waitUntil = (promise: Promise<unknown>) => {
      value = promise;
    };
    listeners.get(event)!({ waitUntil, respondWith: waitUntil, ...props });
    return value;
  }
  return {
    caches,
    tabs,
    emit,
    skipped: () => skipped,
    fetch: (url: string, mode = 'cors', method = 'GET') =>
      emit('fetch', { request: { url, mode, method } }),
  };
}

test('precache contains every lazy chunk, stylesheet, font and texture at either deployment path', async () => {
  const source = release();
  assert.equal(release(), source);
  assert.notEqual(release('changed CSS'), source);
  for (const scope of [origin, project]) {
    const sw = worker(scope, source);
    await sw.emit('install');
    assert.equal(sw.skipped(), false);
    const [cache] = sw.caches.values();
    assert.deepEqual(
      cache,
      new Set(files.map((name) => scope + (name === 'index.html' ? '' : name))),
    );
    assert.equal(await sw.fetch(scope + '?source=pwa', 'navigate'), scope);
    assert.equal(await sw.fetch(scope + 'index.html?room=ABCD', 'navigate'), scope);
    assert.equal(await sw.fetch(scope + 'assets/lazy.css'), scope + 'assets/lazy.css');
  }
});

test('activation deletes only this application scope’s obsolete release', async () => {
  const caches = new Map([['another-game', new Set<string>()]]);
  const source = release();
  const root = worker(origin, source, caches);
  const old = worker(project, source, caches);
  const update = worker(project, release('B'), caches);
  await root.emit('install');
  await old.emit('install');
  await update.emit('install');
  const installed = [...caches.keys()];
  assert.equal(installed.length, 4);
  await update.emit('activate');
  assert.deepEqual([...caches.keys()], [installed[0], installed[1], installed[3]]);
});

test('a v1 upgrade reclaims only a matched local shell and runtime pair', async () => {
  const current = 'geofighters-1.0.0-my3x3cy6-';
  const other = 'geofighters-1.0.0-aaaa1111-';
  const mixed = 'geofighters-1.0.0-bbbb2222-';
  const app = [project, project + 'index.html'];
  const old = new Map([
    ['other-site', new Set([project])],
    [other + 'shell', new Set([origin, origin + 'index.html'])],
    [other + 'runtime', new Set([origin + 'assets/b.js'])],
    [mixed + 'shell', new Set(app)],
    [mixed + 'runtime', new Set([origin + 'unrelated/asset'])],
    [current + 'shell', new Set(app)],
    [current + 'runtime', new Set([project + 'assets/main.js'])],
  ]);
  const keep = [...old.keys()].slice(0, 5);
  const next = worker(project, release(), old);
  await next.emit('install');
  await next.emit('activate');
  assert.deepEqual([...old.keys()].slice(0, -1), keep);
  assert.equal(await next.fetch(project, 'navigate'), project);
});

test('the worker lets the network handle APIs, sockets, other apps and non-GET requests', () => {
  const sw = worker(project, release());
  for (const url of [
    origin,
    origin + 'assets/main.js',
    'https://remote.example/assets/main.js',
    ...[
      'ice',
      'health',
      'leaderboard?limit=10',
      'socket.io/?transport=polling',
      'api/data',
      'sw.js',
      '?private=1',
    ].map((path) => project + path),
  ])
    assert.equal(sw.fetch(url), undefined);
  assert.equal(sw.fetch(project + 'assets/main.js', 'cors', 'POST'), undefined);
  assert.equal(sw.fetch(project + 'leaderboard', 'navigate'), undefined);
});

test('updates wait for the menu request and never override a second game window', async () => {
  const sw = worker(project, release());
  const messages: string[] = [];
  const source = { id: 'a', url: project, postMessage: (value: string) => messages.push(value) };
  sw.tabs.push(source, { id: 'b', url: project + 'index.html?source=pwa' });
  await sw.emit('message', { data: 'SKIP_WAITING', source });
  assert.equal(sw.skipped(), false);
  assert.deepEqual(messages, ['UPDATE_BLOCKED']);
  sw.tabs[1].url = origin + 'other-game/';
  await sw.emit('message', { data: 'SKIP_WAITING', source });
  assert.equal(sw.skipped(), true);
});

test('social image URLs keep the deployment directory and omit room codes or credentials', () => {
  assert.equal(shareImageUrl(), 'https://marwanmoh11.github.io/Geo-FightersV2/icons/share.jpg');
  assert.equal(
    shareImageUrl('https://example.org/arcade/geo'),
    'https://example.org/arcade/geo/icons/share.jpg',
  );
  assert.equal(shareImageUrl('https://example.org/'), 'https://example.org/icons/share.jpg');
  for (const url of [
    'https://example.org/?join=FPGA',
    'http://example.org',
    'https://user@host.dev',
    'javascript:void(0)',
    'https://example.org/#join',
  ])
    assert.throws(() => shareImageUrl(url));
});
