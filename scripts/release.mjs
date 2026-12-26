import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { unzipSync } from 'fflate';
import { build } from 'vite';
import { isGameFile } from '../server/website.js';
import { defaultEndpoint, publicOrigin } from './check-server.mjs';
import { releaseZip } from './release-zip.mjs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const server = publicOrigin(process.env.VITE_SIGNALING_SERVER_URL || defaultEndpoint);
const prefix = 'geofighters-' + pkg.version;
const output = 'releases';
const serverFiles = [
  '.dockerignore',
  '.env.example',
  'Dockerfile',
  'LICENSE',
  'package.json',
  'package-lock.json',
  'render.yaml',
  'server.js',
  'server/rooms.js',
  'server/http.js',
  'server/website.js',
  'shared/protocol.js',
  'shared/scoring.js',
  'scripts/check-server.mjs',
  'docs/RELEASE.md',
  'docs/PRESS.md',
  'docs/QA.md',
];

function readFiles(root, files, prefix = '') {
  return Object.fromEntries(files.map((file) => [prefix + file, readFileSync(join(root, file))]));
}

function webFiles(root, sameOrigin = false) {
  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();
  const client = files
    .filter((path) => path.endsWith('.js'))
    .map((path) => readFileSync(join(root, path), 'utf8'))
    .join('\n');
  const index = readFileSync(join(root, 'index.html'), 'utf8');
  assert.ok(!/(?:href|src)="\//.test(index), 'Absolute URLs break portal and Pages uploads.');
  if (!sameOrigin) assert.ok(client.includes(server), 'Missing party server in the web build');
  assert.ok(
    !/__coop|__balance|__fireEvent|__spawner|__renderer/.test(client),
    'QA hooks found in the production bundle.',
  );
  const card = readFileSync(join(root, 'icons/share.jpg'));
  assert.ok(card.length < 160 * 1024 && card.readUInt16BE(0) === 0xffd8, 'Invalid share card');
  assert.match(index, /property="og:image" content="https:\/\/[^"]+\/icons\/share\.jpg"/);
  const worker = readFileSync(join(root, 'sw.js'), 'utf8');
  assert.ok(!/__BUILD_ID__|__PRECACHE_ASSETS__/.test(worker), 'Unstamped service worker.');
  const paths = JSON.parse(worker.match(/const FILES = (\[.*\]);/)?.[1] || '[]');
  const cache = paths.map((path) => (path === './' ? 'index.html' : path)).sort();
  assert.deepEqual(
    cache,
    files.filter((path) => path !== 'sw.js'),
    'Offline files differ from the web release.',
  );
  for (const path of files) assert.ok(isGameFile(path), 'Unexpected web file ' + path);
  return files;
}

function pack(kind, entries) {
  const name = prefix + '-' + kind + '.zip';
  const files = Object.keys(entries).sort();
  const bytes = releaseZip(entries);
  const check = unzipSync(bytes);
  assert.deepEqual(Object.keys(check).sort(), files);
  for (const file of files)
    assert.ok(entries[file].equals(check[file]), 'Corrupt archive entry ' + file);
  console.log(name, files.length, 'files,', bytes.byteLength, 'bytes');
  return { name, bytes, hash: createHash('sha256').update(bytes).digest('hex') };
}

console.log('Building for', server);
const verify = spawnSync(process.execPath, [process.env.npm_execpath, 'run', 'verify'], {
  env: { ...process.env, VITE_SIGNALING_SERVER_URL: server },
  stdio: 'inherit',
});
if (verify.error) throw verify.error;
if (verify.status !== 0) process.exit(verify.status ?? 1);
const service = readFiles('.', serverFiles.sort());
const archives = [pack('web', readFiles('dist', webFiles('dist'))), pack('server', service)];
// Make a separate, fully stamped build. Rewriting a hashed client in place
// would leave installed games and service workers with stale party settings.
const site = mkdtempSync(join(tmpdir(), 'geofighters-site-'));
try {
  await build({
    logLevel: 'error',
    define: { 'import.meta.env.VITE_SIGNALING_SERVER_URL': 'window.location.origin' },
    build: { outDir: site, emptyOutDir: true },
  });
  const files = webFiles(site, true);
  archives.push(
    pack('selfhost', {
      ...service,
      ...readFiles(site, files, 'server/site/'),
      'server/site/files.json': Buffer.from(JSON.stringify(files)),
    }),
  );
} finally {
  rmSync(site, { recursive: true, force: true });
}
mkdirSync(output, { recursive: true });
for (const { name, bytes } of archives) writeFileSync(join(output, name), bytes);
writeFileSync(
  join(output, 'SHA256SUMS'),
  archives.map(({ hash, name }) => hash + '  ' + name + '\n').join(''),
);
console.log(
  'Verified ZIP contents. Check the destination with npm run check:server before publishing.',
);
