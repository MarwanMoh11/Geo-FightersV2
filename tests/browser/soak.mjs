/** Real-time release playthrough. The agent sees the HUD and uses the game's
 * actual keyboard/buttons. No debug hooks, injections into the world, or clock skips. */
import assert from 'node:assert/strict';
import { withGame } from './harness.mjs';

const seconds = (text) => text.split(':').reduce((t, n) => 60 * t + Number(n), 0);
const profile = process.env.GEO_PLAY_STYLE ?? 'orbit';
const keys = ['KeyD', 'KeyS', 'KeyA', 'KeyW'];
const directions = profile === 'straight' ? ['KeyW', 'KeyS'] : keys;
const prioritise = [
  'monowire',
  'needle',
  'orbital',
  'overclock',
  'repeater',
  'pulse',
  'rail',
  'damage',
  'fire rate',
  'tracer',
  'cooldown',
  'flame',
  'magnet',
  'speed',
  'health',
  'armor',
];
const timeout = Number(process.env.GEO_SOAK_LIMIT ?? 840);

await withGame(
  async ({ open, shot }) => {
    const page = await open('Solo', {
      debug: false,
      quality: null,
      viewport: { width: 1280, height: 800 },
    });
    assert.equal(
      await page.evaluate(() => window.__coop || window.uiState || window.world),
      undefined,
    );
    await page.locator('.play-cta').click();
    await page.locator('.onb-skip').click();
    const choice = page.locator('.proto-card');
    await choice.first().waitFor();
    const options = await choice.allTextContents();
    const index = (await page.getByText(/Try Vampiric Cache/i).isVisible())
      ? options.findIndex((s) => /vampiric cache/i.test(s))
      : options.findIndex((s) => /overclock|mirror|momentum/i.test(s));
    console.log('Protocol', options[Math.max(0, index)]);
    await choice.nth(Math.max(0, index)).click();
    const start = Date.now();
    let lastTime = 0,
      lastMoved = start,
      lastLine = -10,
      lastShot = -30,
      key,
      extracted = false;
    while (Date.now() - start < timeout * 1000) {
      const info = await page.evaluate(() => {
        const get = (s) => document.querySelector(s)?.textContent?.trim() ?? '';
        return {
          time: get('.hud-top time'),
          health: get('.hp-val'),
          level: get('.vitals .level'),
          kills: get('.meta .kills strong'),
          credits: get('.meta .credits strong'),
          overclock: /100%|ready/i.test(get('.vitals')),
          options: [...document.querySelectorAll('.choice-card:not(.proto-card)')].map((el) =>
            el.textContent.trim(),
          ),
          chest: !!document.querySelector('.continue-btn:not(:disabled)'),
          extract: !!document.querySelector('.choice.extract'),
          end: !!document.querySelector('.again,.payout-total'),
          panel: get('[role=dialog]').slice(0, 125),
        };
      });
      const t = seconds(info.time);
      const filtered = JSON.stringify([
        info.time,
        info.health,
        info.level,
        info.kills,
        info.credits,
      ]);
      if (t > lastTime) {
        lastTime = t;
        lastMoved = Date.now();
      }
      if (t - lastLine >= 10) {
        console.log(filtered);
        lastLine = t;
      }
      if (t - lastShot >= 30) {
        await shot(page, 'run-' + String(t).padStart(3, '0'));
        lastShot = t;
      }
      if (info.end) {
        console.log('Finished', extracted ? 'extraction' : 'down', lastTime, info.panel);
        await shot(page, 'final');
        return;
      }
      if (info.extract && !extracted) {
        await page.locator('.choice.extract').click();
        extracted = true;
      } else if (info.options.length) {
        const weight = (s) => {
          const i = prioritise.findIndex((item) => s.toLowerCase().includes(item));
          return i === -1 ? 99 : i;
        };
        const index = info.options.map((s, i) => [i, weight(s)]).sort((a, b) => a[1] - b[1])[0][0];
        const button = page.locator('.choice-card:not(.proto-card)').nth(index);
        if (await button.isEnabled({ timeout: 1200 }).catch(() => false)) {
          console.log('Upgrade', info.time, info.level, info.options[index].slice(0, 64));
          await button.click({ timeout: 900 }).catch(() => {});
        }
      } else if (info.chest) {
        await page
          .locator('.continue-btn')
          .click({ timeout: 900 })
          .catch(() => {});
      } else if (/got it/i.test(info.panel)) {
        await page
          .getByRole('button', { name: /got it/i })
          .click({ timeout: 900 })
          .catch(() => {});
      } else if (/resume/i.test(info.panel)) {
        await page.keyboard.press('Escape');
      }
      if (!info.panel && profile !== 'idle') {
        const target =
          directions[Math.floor(t / (profile === 'straight' ? 6 : 3)) % directions.length];
        if (target !== key) {
          if (key) await page.keyboard.up(key);
          await page.keyboard.down(target);
          key = target;
        }
        if (info.overclock) await page.keyboard.press('Space');
      } else if (key) {
        await page.keyboard.up(key);
        key = undefined;
      }
      assert.ok(
        Date.now() - lastMoved < 22000,
        'Run stopped advancing at ' + filtered + ' ' + info.panel,
      );
      await page.waitForTimeout(225);
    }
    throw new Error('Run did not end within ' + timeout + ' seconds');
  },
  { release: true },
);
