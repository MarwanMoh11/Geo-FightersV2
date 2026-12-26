/** Isolated production bundle and real signaling server. No live rooms, scores or user profiles. */
import { once } from 'node:events';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { build, preview } from 'vite';
import { createGameServer } from '../../server.js';

export async function withGame(suite, { release = false, httpOnly = false } = {}) {
  const temp = await mkdtemp(join(tmpdir(), 'geofighters-test-'));
  const net = createGameServer({ leaderboardFile: null });
  const errors = new Set(),
    pages = new Set();
  const before = process.env.VITE_SIGNALING_SERVER_URL;
  let site, driver;
  const artifacts = process.env.GEO_TEST_ARTIFACTS;
  try {
    net.server.listen(0, '127.0.0.1');
    await once(net.server, 'listening');
    process.env.VITE_SIGNALING_SERVER_URL = 'http://127.0.0.1:' + net.server.address().port;
    const ws = 'ws://127.0.0.1:' + net.server.address().port + '/socket.io/?';
    let refusals = 0;
    if (httpOnly) {
      // Act like an HTTP proxy that refuses WebSocket upgrades. Leave the
      // client's normal transport negotiation and real polling requests intact.
      net.io.engine.use((req, _res, next) => {
        if (req._query?.transport !== 'websocket') return next();
        refusals++;
        next(new Error('HTTP only'));
      });
    }
    const options = {
      mode: release ? 'production' : 'qa',
      logLevel: 'error',
      build: { outDir: temp, emptyOutDir: true },
      preview: { port: 0, host: '127.0.0.1', open: false },
    };
    await build(options);
    site = await preview(options);
    const url = 'http://127.0.0.1:' + site.httpServer.address().port + '/';
    const channel =
      process.env.GEO_CHROME_CHANNEL ?? (process.platform === 'darwin' ? 'chrome' : undefined);
    driver = await chromium.launch({
      headless: true,
      channel: channel || undefined,
      args: [
        '--mute-audio',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
        '--enable-unsafe-swiftshader',
      ],
    });
    async function shot(page, id) {
      if (!artifacts || page.isClosed()) return;
      await mkdir(artifacts, { recursive: true });
      await page.screenshot({ path: join(artifacts, id + '.png'), timeout: 5000 });
    }
    async function open(
      name,
      {
        room = '',
        debug = true,
        browser = driver,
        context,
        relay = false,
        touch = false,
        viewport,
        initialise,
        unlocks,
        quality = process.env.GEO_TEST_QUALITY ?? 'medium',
      } = {},
    ) {
      const p = context
        ? await context.newPage()
        : await browser.newPage({
            viewport:
              viewport ?? (touch ? { width: 844, height: 390 } : { width: 1080, height: 680 }),
            hasTouch: touch,
            isMobile: touch,
            serviceWorkers: 'block',
          });
      pages.add(p);
      p.on('close', () => pages.delete(p));
      p.setDefaultTimeout(Number(process.env.GEO_TEST_TIMEOUT) || 25_000);
      p.on('pageerror', (e) => errors.add(name + ' ' + e.stack));
      p.on('console', (m) => {
        if (m.type() !== 'error') return;
        const message = m.text();
        if (
          httpOnly &&
          message.startsWith("WebSocket connection to '" + ws) &&
          message.endsWith('Error during WebSocket handshake: Unexpected response code: 400')
        )
          return;
        errors.add(name + ' ' + message.slice(0, 500));
      });
      await p.addInitScript(
        ({ name, relay, quality, unlocks, silenceOutput, gameOrigin }) => {
          // Firefox and WebKit don't share Chromium's mute switch. Leave
          // their Web Audio clocks and internal graph intact, with no speaker.
          if (silenceOutput && window.AudioNode) {
            const connect = AudioNode.prototype.connect;
            AudioNode.prototype.connect = function (...args) {
              if (args[0] === this.context.destination) return args[0];
              return connect.apply(this, args);
            };
          }
          // Tests can navigate away and back in the same tab. Only seed
          // player settings on the isolated game origin, never on about:blank.
          if (location.origin !== gameOrigin) return;
          if (relay) Object.defineProperty(window, 'RTCPeerConnection', { value: undefined });
          if (localStorage.getItem('geo_player_name') === null)
            localStorage.setItem('geo_player_name', name);
          if (quality && !localStorage.getItem('geofighters_settings'))
            localStorage.setItem('geofighters_settings', JSON.stringify({ qualityLevel: quality }));
          if (unlocks && !localStorage.getItem('geo_unlocked_achievements'))
            localStorage.setItem('geo_unlocked_achievements', JSON.stringify(unlocks));
        },
        {
          name,
          relay,
          quality,
          unlocks,
          silenceOutput: browser !== driver,
          gameOrigin: new URL(url).origin,
        },
      );
      if (initialise) await p.addInitScript(initialise);
      const query = new URLSearchParams();
      if (debug) query.set('debug', '1');
      if (room) query.set('join', room);
      await p.goto(url + (query.size ? '?' + query : ''));
      if (room) await p.locator('.lobby-code').waitFor();
      else await p.locator('.play-cta:enabled').waitFor();
      return p;
    }
    try {
      await suite({ open, shot, game: net, url, driver, outDir: temp });
      if (httpOnly) assert.ok(refusals >= pages.size, 'The WebSocket refusal was bypassed');
      assert.deepEqual([...errors], [], 'Browser reported errors');
      assert.deepEqual([...net.party.drops], [], 'Unexpected network protocol violations');
    } catch (e) {
      for (const error of errors) console.error(error);
      await Promise.allSettled(
        [...pages].map(async (p, i) => {
          console.error(
            'Page ' +
              i +
              ': ' +
              (await p.locator('body').innerText({ timeout: 2000 }))
                .replace(/\s+/g, ' ')
                .slice(0, 480),
          );
          await shot(p, 'failure-' + i);
        }),
      );
      throw e;
    }
  } finally {
    if (before === undefined) delete process.env.VITE_SIGNALING_SERVER_URL;
    else process.env.VITE_SIGNALING_SERVER_URL = before;
    await driver?.close();
    if (site) await site.close();
    await net.close();
    await rm(temp, { recursive: true, force: true });
  }
}

export async function startParty(host, guests) {
  for (const guest of guests) await guest.getByRole('button', { name: /ready up/i }).click();
  await host.getByRole('button', { name: /start run/i }).click();
  await Promise.all(
    [host, ...guests].map(async (p) => {
      await p.locator('.proto-card').first().click();
      await p.waitForFunction(
        (count) =>
          window.uiState?.gameState === 'PLAYING' &&
          uiState.gameTime > 1 &&
          !uiState.showProtocolChoice &&
          world.count('isPlayer') === count &&
          world.count('isEnemy') > 0,
        guests.length + 1,
      );
    }),
  );
}
