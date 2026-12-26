/** Exercise the real LAN launcher without exposing a listener to another
 * machine. Map a private test hostname to loopback only in these browser tabs. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { chromium } from 'playwright';
import jsQR from 'jsqr';
import { startLanGame } from '../../scripts/play-lan.mjs';
import { PROTOCOL_VERSION } from '../../shared/protocol.js';

const host = '127.0.0.1';
const hostname = 'arena.test';
const reserve = createServer().listen(0, host);
await once(reserve, 'listening');
const { port } = reserve.address();
await new Promise((done) => reserve.close(done));
process.env.VITE_GAME_HOSTS = hostname;
process.env.VITE_SIGNALING_SERVER_URL = 'https://unused.invalid';
const game = await startLanGame({ host, hostname, port, leaderboardFile: null });
const errors = [];
const shots = process.env.GEO_TEST_ARTIFACTS;
let browser;

async function pilot(name, phone = false) {
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    isMobile: phone,
    hasTouch: phone,
  });
  page.setDefaultTimeout(Number(process.env.GEO_TEST_TIMEOUT) || 25000);
  await page.addInitScript(
    ({ name, qualityLevel }) => {
      localStorage.setItem('geo_player_name', name);
      localStorage.setItem(
        'geofighters_settings',
        JSON.stringify({ scoreSharing: 'off', qualityLevel }),
      );
    },
    { name, qualityLevel: process.env.GEO_TEST_QUALITY ?? 'auto' },
  );
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('**/*', (route) => {
    const uri = new URL(route.request().url());
    if (/^https?:$/.test(uri.protocol) && uri.origin !== game.origin) {
      errors.push('Unexpected request to ' + uri.origin);
      return route.abort();
    }
    return route.continue();
  });
  return page;
}

async function decode(page, code) {
  // Decode the rendered pixels independently, rather than reading the internal link.
  const img = page.getByRole('img', { name: 'Scan to join room ' + code });
  await img.waitFor();
  const png = await img.screenshot();
  const pixels = await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const { width, height } = bitmap;
    const ctx = new OffscreenCanvas(width, height).getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    let raw = '';
    for (let i = 0; i < rgba.length; i += 8192)
      raw += String.fromCharCode(...rgba.subarray(i, i + 8192));
    return { width, height, bytes: btoa(raw) };
  }, png.toString('base64'));
  const result = jsQR(
    new Uint8ClampedArray(Buffer.from(pixels.bytes, 'base64')),
    pixels.width,
    pixels.height,
  );
  assert.ok(result, 'Rendered QR must be decodable');
  const url = new URL(result.data);
  assert.equal(url.href, game.origin + '/?join=' + code);
  assert.ok(
    await page.locator('.share').evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
  );
  return url.href;
}

try {
  const loopback = 'http://' + host + ':' + port;
  for (const path of ['/health', '/ice', '/leaderboard?limit=1']) {
    const res = await fetch(loopback + path, { headers: { Origin: game.origin } });
    assert.equal(res.status, 200);
    const json = await res.json();
    if (path === '/health') assert.equal(json.protocol, PROTOCOL_VERSION);
    if (path === '/ice') assert.ok(Array.isArray(json.iceServers));
    if (path.startsWith('/leaderboard')) assert.equal(json.total, 0);
  }
  assert.equal(
    (await fetch(loopback + '/health', { headers: { Origin: 'http://other.test' } })).status,
    403,
  );
  console.log(
    '✓ The game, discovery, ICE and scores use one local port and enforce the selected origin',
  );
  browser = await chromium.launch({
    headless: true,
    channel:
      (process.env.GEO_CHROME_CHANNEL ?? (process.platform === 'darwin' ? 'chrome' : '')) ||
      undefined,
    args: [
      '--mute-audio',
      '--no-proxy-server',
      '--host-resolver-rules=MAP ' + hostname + ' ' + host,
      '--enable-unsafe-swiftshader',
      '--disable-renderer-backgrounding',
    ],
  });
  const leader = await pilot('Cinder');
  await leader.goto(game.origin + '/?debug=1&private=ignored#private');
  await leader.getByRole('button', { name: /play with friends/i }).click();
  assert.equal(
    await leader.evaluate(() => !!(window.world || window.__coop || window.uiState)),
    false,
  );
  await leader.getByRole('button', { name: /host a lobby/i }).click();
  const code = await leader.locator('.lobby-code').innerText();
  await leader.getByRole('button', { name: 'Show invite QR code' }).click();
  const url = await decode(leader, code);
  if (shots) {
    await mkdir(shots, { recursive: true });
    await leader.screenshot({ path: join(shots, 'party-qr.png') });
  }
  await leader.keyboard.press('Escape');
  await leader.getByRole('button', { name: 'Show invite QR code' }).waitFor();
  assert.equal(await leader.locator('.lobby-code').innerText(), code);
  const phone = await pilot('Scout', true);
  await phone.goto(url);
  await phone.getByRole('button', { name: /ready up/i }).waitFor();
  assert.equal(await phone.locator('.lobby-code').innerText(), code);
  assert.equal(new URL(phone.url()).search, '');
  await phone.setViewportSize({ width: 320, height: 568 });
  await phone.getByRole('button', { name: 'Show invite QR code' }).tap();
  await decode(phone, code);
  if (shots) await phone.screenshot({ path: join(shots, 'phone-qr.png') });
  await phone.getByRole('button', { name: 'Hide invite QR code' }).tap();
  console.log(
    '✓ Desktop and phone QR pixels decode to the clean invite and the invitation opens the same room',
  );
  await phone.getByRole('button', { name: /ready up/i }).tap();
  await leader.getByRole('button', { name: /start run/i }).click();
  const start = performance.now();
  await Promise.all(
    [leader, phone].map(async (p) => {
      await p.locator('.proto-card').first().click();
      await p
        .locator('.hud-top time')
        .filter({ hasText: /00:0[2-9]|00:[1-5]\d/ })
        .waitFor();
      assert.equal(await p.locator('.squad .mate').count(), 1);
    }),
  );
  const diagnostics = await leader.evaluate(() => {
    const gl = document.querySelector('#app > canvas').getContext('webgl2');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      software: /swiftshader|llvmpipe|software raster/i.test(
        gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
      ),
      renderScale: +(gl.drawingBufferWidth / innerWidth).toFixed(2),
    };
  });
  console.log(
    'Start to two seconds of live combat',
    Math.round(performance.now() - start),
    'ms',
    diagnostics,
  );
  if (diagnostics.software && (process.env.GEO_TEST_QUALITY ?? 'auto') === 'auto')
    assert.ok(diagnostics.renderScale <= 0.8, 'Auto exceeded the software rendering budget');
  await leader.keyboard.press('g');
  await phone.getByLabel('Cinder marked a position').waitFor();
  assert.deepEqual(errors, []);
  console.log(
    '✓ Co-op reached live combat and the phone received a ping, with no account or custom server setup',
  );
} catch (error) {
  for (const context of browser?.contexts() ?? []) {
    for (const page of context.pages()) {
      if (page.isClosed()) continue;
      console.error(
        'Lobby state',
        await page
          .evaluate(() => ({
            clock: document.querySelector('.hud-top time')?.textContent,
            route: document.querySelector('.net-chip')?.textContent,
            ready: !!document.querySelector('.proto-card'),
            alert: document.querySelector('[role=alert]')?.textContent,
          }))
          .catch(() => 'unavailable'),
      );
    }
  }
  throw error;
} finally {
  await browser?.close();
  await game.close();
}
