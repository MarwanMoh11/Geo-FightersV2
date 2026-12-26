/** Three independent production engines, normal UI controls and a real host
 * handoff. Keep ICE local. Each engine can use the Socket.IO fallback. */
import assert from 'node:assert/strict';
import { firefox, webkit } from 'playwright';
import { withGame } from './harness.mjs';
import { conditionRtc } from './netConditions.mjs';

const options = {
  debug: false,
  quality: 'medium',
  initialise: conditionRtc,
};
const waitForClock = (p, min) =>
  p.waitForFunction((n) => {
    const clock = document.querySelector('.hud-top time')?.textContent ?? '';
    const [m, s] = clock.split(':').map(Number);
    return m * 60 + s >= n;
  }, min);
const transport = (p) => p.locator('.net-chip').innerText();
const verifyPing = (p, name) =>
  p.getByLabel(name + ' marked a position', { exact: true }).waitFor();
await withGame(
  async ({ open, shot, game, driver }) => {
    const browsers = [];
    try {
      const web = await webkit.launch();
      browsers.push(web);
      const fox = await firefox.launch({ firefoxUserPrefs: { 'media.volume_scale': '0.0' } });
      browsers.push(fox);
      console.log('Chromium', driver.version(), 'WebKit', web.version(), 'Firefox', fox.version());
      const host = await open('Alpha', options);
      await host.getByRole('button', { name: /play with friends/i }).click();
      await host.getByRole('button', { name: /host a lobby/i }).click();
      const room = await host.locator('.lobby-code').innerText();
      const touch = await open('Comet', { ...options, room, browser: web, touch: true });
      const desktop = await open('Bolt', { ...options, room, browser: fox });
      const pages = [host, touch, desktop];
      const party = game.party.rooms.get(room);
      const first = party.hostId;
      await touch.getByRole('button', { name: /ready up/i }).tap();
      await desktop.getByRole('button', { name: /ready up/i }).click();
      await host.getByRole('button', { name: /start run/i }).click();
      await Promise.all(
        pages.map(async (p, i) => {
          const protocol = p.locator('.proto-card').first();
          if (i === 1) await protocol.tap();
          else await protocol.click();
          await waitForClock(p, 3);
          assert.equal(await p.locator('.squad .mate').count(), 2);
          assert.equal(
            await p.evaluate(() => !!(window.__coop || window.uiState || window.world)),
            false,
          );
          assert.equal(
            await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
            true,
          );
          await shot(p, ['chrome', 'webkit', 'firefox'][i] + '-party');
        }),
      );
      assert.ok([...party.players].every(([id, p]) => id === first || p.synced));
      console.log(
        '✓ Three production builds joined and synchronized',
        await Promise.all(pages.map(transport)),
      );
      await touch.getByRole('button', { name: 'Ping squad' }).tap();
      await Promise.all([host, desktop].map((p) => verifyPing(p, 'Comet')));
      console.log('✓ A touch ping in WebKit reached both desktop players');
      await host.close();
      await Promise.all(
        [touch, desktop].map((p) => p.locator('.squad .mate.away').first().waitFor()),
      );
      assert.notEqual(party.hostId, first);
      const promoted = party.players.get(party.hostId).name;
      const prior = await desktop.locator('.hud-top time').innerText();
      const [mm, ss] = prior.split(':').map(Number);
      await Promise.all([touch, desktop].map((p) => waitForClock(p, mm * 60 + ss + 3)));
      await desktop.keyboard.press('KeyG');
      await verifyPing(touch, 'Bolt');
      await Promise.all([shot(touch, 'webkit-handoff'), shot(desktop, 'firefox-handoff')]);
      console.log(
        '✓ ' + promoted + ' took over, time advanced and Firefox pinged WebKit',
        await Promise.all([touch, desktop].map(transport)),
      );
    } finally {
      await Promise.allSettled(browsers.map((b) => b.close()));
    }
  },
  { release: true },
);
