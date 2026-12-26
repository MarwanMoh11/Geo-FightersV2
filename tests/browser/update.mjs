/** Exercise service worker activation in a live browser under a Pages subpath.
 * Optionally rehearse the 1.0 transition from an archived production build. */
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { preview } from 'vite';
import { withGame } from './harness.mjs';
import { conditionRtc } from './netConditions.mjs';

const base = '/Geo-FightersV2/';
const legacy = process.env.GEO_PREVIOUS_WEB_DIR;
const button = (page, name) => page.getByRole('button', { name });
const openGame = async (page, url) => {
  page.setDefaultTimeout(22000);
  await page.goto(url);
  await page.locator('.play-cta:enabled').waitFor();
};
const keys = (page) => page.evaluate(() => caches.keys());
const update = async (page) => {
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.ready).update();
  });
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.ready).waiting);
};

async function previousParty(driver, site, endpoint, game) {
  const browsers = await Promise.all(
    ['Pilot', 'Wing'].map(async (name) => {
      const p = await driver.newPage({ serviceWorkers: 'block' });
      await p.addInitScript(conditionRtc);
      await p.addInitScript(
        ({ name, endpoint }) => {
          localStorage.setItem('geo_player_name', name);
          localStorage.setItem('geo_server_url', endpoint);
          localStorage.setItem('geo_onboarded', '1');
          Object.defineProperty(window, 'RTCPeerConnection', { value: undefined });
        },
        { name, endpoint },
      );
      await openGame(p, site);
      await button(p, /play with friends/i).click();
      return p;
    }),
  );
  const [host, guest] = browsers;
  await button(host, /host a lobby/i).click();
  const room = await host.locator('.lobby-code').innerText();
  assert.equal(game.party.rooms.get(room).protocol, 1);
  await guest.getByLabel('Room code', { exact: true }).fill(room);
  await button(guest, /^join$/i).click();
  await button(guest, /ready up/i).click();
  await button(host, /start run/i).click();
  await Promise.all(
    browsers.map(async (p) => {
      await p.locator('.proto-card').first().click();
      await p
        .locator('.hud-top .timer')
        .filter({ hasText: /00:0[2-9]/ })
        .waitFor();
    }),
  );
  await Promise.all(browsers.map((p) => p.close()));
  console.log(
    '✓ Two original 1.0 clients hosted, joined and played through the 2.0 server in a separate legacy room',
  );
}

await withGame(
  async ({ driver, game, outDir }) => {
    const next = await mkdtemp(join(tmpdir(), 'geo-update-'));
    let port = 0,
      site,
      url;
    async function mount(root) {
      if (site) await site.close();
      site = await preview({
        configFile: false,
        root,
        base,
        logLevel: 'error',
        build: { outDir: root },
        preview: {
          host: '127.0.0.1',
          port,
          open: false,
          strictPort: true,
          headers: { 'Cache-Control': 'no-store' },
        },
      });
      const actual = site.httpServer.address().port;
      if (port) assert.equal(actual, port);
      port = actual;
      url = 'http://127.0.0.1:' + port + base;
    }
    const ctx = await driver.newContext({ serviceWorkers: 'allow' });
    const errors = [];
    ctx.on('weberror', (e) => errors.push(e.error().message));
    try {
      const page = await ctx.newPage();
      if (legacy) {
        await mount(resolve(legacy));
        await previousParty(driver, url, 'http://127.0.0.1:' + game.server.address().port, game);
        await openGame(page, url);
        // The deployed build can attach its load listener after load. Install
        // its unmodified worker explicitly to model an existing installation.
        await page.evaluate(() => {
          if (!navigator.serviceWorker.controller) void navigator.serviceWorker.register('./sw.js');
        });
        await page.waitForFunction(() => !!navigator.serviceWorker.controller);
        await page.locator('.play-cta:enabled').waitFor();
        assert.ok((await keys(page)).some((k) => k.endsWith('-shell')));
        await page.evaluate(() => {
          localStorage.setItem('geo_credits', '837');
          localStorage.setItem('geo_player_name', 'Comet');
          localStorage.setItem('geo_unlocked_achievements', '["ach_damage_50k"]');
          localStorage.setItem('geo_selected_character', '"lash"');
        });
        await mount(outDir);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.locator('.play-cta:enabled').waitFor();
        await page.locator('.update-btn').click();
        await page.waitForFunction(
          async () =>
            !(await caches.keys()).some((k) => k.endsWith('-shell') || k.endsWith('-runtime')),
        );
        await page.locator('.play-cta').filter({ hasText: /Lash/i }).waitFor();
        assert.equal((await page.locator('.credits').first().textContent()).trim(), '837 credits');
        assert.equal(await page.evaluate(() => localStorage.getItem('geo_player_name')), 'Comet');
        console.log(
          '✓ Deployed 1.0 worker upgraded in place with its profile, currency and unlocked fighter intact',
        );
      } else {
        await mount(outDir);
        await openGame(page, url);
        await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      }
      const original = await keys(page);
      assert.equal(original.length, 1);
      const second = await ctx.newPage();
      await openGame(second, url);
      await page.bringToFront();
      await page.locator('.play-cta:enabled').click();
      await page.locator('.onb-skip').click();
      await page.locator('.proto-card').first().click();
      await page
        .locator('.hud-top time')
        .filter({ hasText: /00:0[1-9]/ })
        .waitFor();
      await cp(outDir, next, { recursive: true });
      const file = join(next, 'sw.js');
      const data = await readFile(file, 'utf8');
      await writeFile(
        file,
        data.replace(/const CACHE = PREFIX \+ '[^']+';/, "const CACHE = PREFIX + 'next-test';"),
      );
      await mount(next);
      await update(page);
      assert.equal(await page.locator('.update-btn').count(), 0);
      await page.keyboard.press('p');
      await button(page, 'Save and quit').click();
      const refresh = page.locator('.update-btn');
      await refresh.click();
      await page.getByText('Close other GeoFighters tabs before updating.').waitFor();
      assert.ok((await keys(page)).includes(original[0]));
      await second.close();
      await Promise.all([page.waitForEvent('load'), refresh.click()]);
      await page
        .locator('.play-cta:enabled')
        .filter({ hasText: /continue/i })
        .waitFor();
      const after = await keys(page);
      assert.equal(after.length, 1);
      assert.match(after[0], /:next-test$/);
      await ctx.setOffline(true);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('.play-cta:enabled').click();
      await button(page, 'Resume run').click();
      await page
        .locator('.hud-top time')
        .filter({ hasText: /00:0[2-9]/ })
        .waitFor();
      assert.deepEqual(errors, []);
      console.log(
        '✓ An update waited through active play and a second tab, then resumed the checkpoint offline under the new worker',
      );
    } finally {
      await ctx.close();
      if (site) await site.close();
      await rm(next, { recursive: true, force: true });
    }
  },
  { release: true },
);
