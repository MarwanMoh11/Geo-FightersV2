/** Install the actual downloads in a fresh directory. Test the Pages subpath
 * and the combined game's default endpoint with three independent clients. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { unzipSync } from 'fflate';
import { preview } from 'vite';
import { conditionRtc } from './netConditions.mjs';

const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const combined = process.argv.includes('--selfhost');
const checks = await readFile('releases/SHA256SUMS', 'utf8');
const root = await mkdtemp(join(tmpdir(), 'geo-release-'));
async function extract(kind) {
  const name = 'geofighters-' + version + '-' + kind + '.zip';
  const zip = await readFile(join('releases', name));
  const digest = createHash('sha256').update(zip).digest('hex');
  assert.ok(checks.split('\n').includes(digest + '  ' + name), 'Archive checksum mismatch');
  const destination = join(root, kind);
  for (const [file, content] of Object.entries(unzipSync(zip))) {
    assert.doesNotMatch(file, /(?:^\/|\\|:|(?:^|\/)\.\.(?:\/|$))/);
    const path = join(destination, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
  return destination;
}

async function run(cwd, ...args) {
  const proc = spawn(process.execPath, args, { cwd, stdio: 'inherit' });
  const [code] = await once(proc, 'exit');
  assert.equal(code, 0, 'Failed to run ' + args[0]);
}
let party, site, browser;
const errors = [];
try {
  const dir = await extract(combined ? 'selfhost' : 'server');
  const out = combined ? join(dir, 'server/site') : await extract('web');
  await run(
    dir,
    process.env.npm_execpath,
    'ci',
    '--omit=dev',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
  );
  const base = combined ? '/' : '/Geo-FightersV2/';
  let origin = '';
  if (!combined) {
    site = await preview({
      configFile: false,
      root: out,
      base,
      logLevel: 'error',
      build: { outDir: out },
      preview: { port: 0, host: '127.0.0.1', open: false },
    });
    origin = 'http://127.0.0.1:' + site.httpServer.address().port;
  }
  party = spawn(process.execPath, ['server.js'], {
    cwd: dir,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      ...process.env,
      PORT: '0',
      ALLOWED_ORIGINS: origin,
      LEADERBOARD_FILE: join(dir, 'test-scores.json'),
      TURN_SECRET: '',
      TURN_URLS: '',
    },
  });
  const [message] = await once(party.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  const port = String(message).match(/listening on (\d+)/);
  assert.ok(port, 'Server failed to bind');
  const endpoint = 'http://127.0.0.1:' + port[1];
  if (combined) origin = endpoint;
  await run(dir, 'scripts/check-server.mjs', endpoint, origin);
  if (combined) {
    const files = JSON.parse(await readFile(join(out, 'files.json'), 'utf8'));
    for (const path of files) {
      const response = await fetch(origin + '/' + path);
      assert.equal(response.status, 200, path);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), await readFile(join(out, path)));
    }
    console.log('✓ Served all', files.length, 'client assets byte-for-byte');
  }

  browser = await chromium.launch({
    headless: true,
    channel:
      (process.env.GEO_CHROME_CHANNEL ?? (process.platform === 'darwin' ? 'chrome' : '')) ||
      undefined,
    args: [
      '--mute-audio',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--enable-unsafe-swiftshader',
    ],
  });
  async function prepare(name, relay = false) {
    const p = await browser.newPage({ viewport: { width: 1152, height: 720 } });
    p.on('pageerror', (err) => errors.push(err.message));
    p.on('request', (req) => {
      const target = new URL(req.url());
      if (
        ['http:', 'https:'].includes(target.protocol) &&
        ![origin, endpoint].includes(target.origin)
      )
        errors.push('Unexpected origin ' + target.origin);
    });
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text().slice(0, 200));
    });
    if (relay)
      await p.addInitScript(() => {
        Object.defineProperty(window, 'RTCPeerConnection', { value: undefined });
      });
    else await p.addInitScript(conditionRtc);
    await p.goto(origin + base + '?debug&max&test');
    await p.getByRole('button', { name: /play with friends/i }).click();
    assert.equal(
      await p.evaluate(() => !!(window.__coop || window.world || window.uiState)),
      false,
    );
    await p.getByLabel('Call sign').fill(name);
    if (!combined) {
      await p.getByText('Advanced', { exact: true }).click();
      await p.getByLabel('Signaling server').fill(endpoint);
      await p.getByText('Advanced', { exact: true }).click();
    }
    return p;
  }
  const host = await prepare('Alpha');
  await host.getByRole('button', { name: /host a lobby/i }).click();
  const room = await host.locator('.lobby-code').innerText();
  const guests = await Promise.all([prepare('Bravo'), prepare('Charlie', true)]);
  for (const p of guests) {
    await p.getByLabel('Room code').fill(room.toLowerCase());
    await p.getByRole('button', { name: 'Join', exact: true }).click();
    await p.getByRole('button', { name: /ready up/i }).click();
  }
  await host.getByRole('button', { name: /start run/i }).click();
  const pages = [host, ...guests];
  await Promise.all(
    pages.map(async (p, i) => {
      await p.locator('.proto-card').first().click();
      await p
        .locator('.net-chip')
        .filter({ hasText: [/mixed/i, /p2p/i, /relay/i][i] })
        .waitFor();
      await p
        .locator('.hud-top time')
        .filter({ hasText: /00:0[3-9]|00:[1-5]\d/ })
        .waitFor();
      assert.equal(await p.locator('.squad .mate').count(), 2);
    }),
  );
  console.log(
    combined
      ? '✓ One server served the game and connected all three players without a server override'
      : '✓ Extracted server and subpath web archive entered combat with direct and relayed players',
  );
  assert.equal(
    await host.evaluate(async () => (await navigator.serviceWorker.ready).scope),
    origin + base,
  );
  await host.close();
  await Promise.all(
    guests.map((p) =>
      p
        .locator('.hud-top time')
        .filter({ hasText: /00:0[7-9]|00:[1-5]\d/ })
        .waitFor(),
    ),
  );
  assert.ok((await guests[0].locator('.net-chip').innerText()).toLowerCase().includes('relay'));
  assert.deepEqual(errors, []);
  console.log('✓ Worker stayed in scope and the match continued after host exit');
  if (!combined && process.argv.includes('--press')) {
    await Promise.all(guests.map((p) => p.close()));
    const { capturePress } = await import('./press.mjs');
    const digest = checks
      .split('\n')
      .find((line) => line.endsWith('-web.zip'))
      .split(' ')[0];
    await capturePress(browser, origin + base, endpoint, version, digest, out);
  }
} finally {
  await browser?.close();
  if (party && party.exitCode === null) {
    const exit = once(party, 'exit');
    party.kill();
    await exit;
  }
  await site?.close();
  await rm(root, { recursive: true, force: true });
}
