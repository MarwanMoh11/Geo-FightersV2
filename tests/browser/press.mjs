/** Read the extracted shipping game through the same menus, inputs and HUD
 * as a player. No clock control, entity injection or hidden HUD layers. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { conditionRtc } from './netConditions.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const directory = 'releases/press';
const commands = ['KeyD', 'KeyS', 'KeyA', 'KeyW'];
function observe() {
  const text = (s) => document.querySelector(s)?.textContent.trim() ?? '';
  const clock = text('.hud-top time');
  const [m, s] = clock.split(':').map(Number);
  const me = document.querySelector('.anchor.local:not([hidden])');
  const mate = document.querySelector('.anchor.mate:not([hidden])');
  const bearing = document.querySelector('.boss-bearing:not([hidden])')?.getBoundingClientRect();
  let wing = null;
  if (me && mate) {
    const a = me.getBoundingClientRect(),
      b = mate.getBoundingClientRect();
    wing = [b.x - a.x, b.y - a.y];
  }
  return {
    clock,
    wing,
    separated: !!wing && !mate.classList.contains('edge') && Math.hypot(...wing) >= 145,
    rescue: me?.classList.contains('down') || mate?.classList.contains('down') ? wing : null,
    bossHeading: bearing ? [bearing.x - innerWidth / 2, bearing.y - innerHeight / 2] : null,
    warning: !!document.querySelector('.banner'),
    bossVisible: !!document.querySelector('.boss-bearing[hidden]'),
    time: m * 60 + s,
    hp: parseInt(text('.hp-val'), 10) || 0,
    level: text('.vitals .level'),
    kills: text('.meta .kills strong'),
    mate: text('.mate-name'),
    ready: !!text('.ready-label'),
    dialog: !!document.querySelector('[role=dialog]'),
    celebrating: !!document.querySelector('.victory-reveal'),
    finished: !!document.querySelector('.payout-total'),
  };
}

export async function capturePress(browser, site, endpoint, version, digest, out) {
  await mkdir(directory, { recursive: true });
  const files = {},
    receipts = [],
    errors = [];
  async function pilot(name, mobile) {
    const page = await browser.newPage({
      viewport: mobile ? { width: 720, height: 1280 } : { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
      isMobile: mobile,
      hasTouch: mobile,
    });
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (req) => {
      const target = new URL(req.url());
      if (
        /^https?:$/.test(target.protocol) &&
        ![new URL(site).origin, endpoint].includes(target.origin)
      )
        errors.push(target.origin);
    });
    await page.addInitScript(conditionRtc);
    await page.addInitScript(
      ({ name, endpoint, mobile }) => {
        localStorage.setItem('geo_player_name', name);
        localStorage.setItem('geo_server_url', endpoint);
        localStorage.setItem(
          'geofighters_settings',
          JSON.stringify({
            qualityLevel: 'high',
            cameraZoom: mobile ? 105 : 115,
            scoreSharing: 'off',
            upgradeAssist: 'all',
          }),
        );
        // A returning pilot's profile makes the two silhouettes distinct.
        if (mobile)
          localStorage.setItem('geo_unlocked_achievements', JSON.stringify(['ach_damage_50k']));
      },
      { name, endpoint, mobile },
    );
    await page.goto(site);
    await page.locator('.play-cta:enabled').waitFor();
    const gpu = await page.evaluate(async () => {
      await document.fonts.ready;
      if (window.world || window.__coop || window.uiState) throw Error('Development build');
      const gl = document.querySelector('#app > canvas')?.getContext('webgl2');
      if (!gl || gl.isContextLost()) throw Error('No active WebGL 2 renderer');
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      return gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
    });
    assert.doesNotMatch(gpu, /swiftshader|llvmpipe|software raster/i);
    console.log(name, gpu);
    return { page, name, gpu, key: '' };
  }
  async function record(pilot, id, live = false) {
    const { page, gpu } = pilot;
    if (!live) {
      // Let Svelte finish opening this surface. Combat, damage text and
      // cooldowns keep animating behind a co-op choice.
      const selector = {
        '01-hangar': '.play-cta:enabled',
        '02-fighters': '[aria-label="Fighter roster"]',
        'field-guide': '[role="tabpanel"] li svg[role="img"]',
        '03-protocols': '.protocol-dialog .proto-card',
        '15-victory': '.victory-reveal .detail',
      }[id];
      await page.waitForFunction(
        (selector) => {
          const target = document.querySelector(selector);
          if (!target || target.closest('[inert]') || !target.getClientRects().length) return false;
          for (let el = target; el; el = el.parentElement) {
            if (Number(getComputedStyle(el).opacity) < 0.99) return false;
            if (
              el
                .getAnimations()
                .some(
                  (a) =>
                    a.playState === 'running' &&
                    Number.isFinite(a.effect?.getComputedTiming().endTime),
                )
            )
              return false;
          }
          return true;
        },
        selector,
        { timeout: 4500 },
      );
      await page.waitForTimeout(150);
      assert.ok(await page.locator(selector).first().isVisible(), 'Capture missed ' + id);
    }
    const hud = await page.evaluate(observe);
    if (live) {
      assert.ok(hud.hp > 0 && hud.mate && !hud.dialog && hud.time > 0, JSON.stringify(hud));
    }
    const data = await page.screenshot({ type: 'png', scale: 'css' });
    const { width, height } = page.viewportSize();
    assert.equal(data.readUInt32BE(16), width);
    assert.equal(data.readUInt32BE(20), height);
    assert.ok(data.length > width * height * 0.03, 'Blank or incomplete capture');
    const hash = sha(data);
    assert.ok(
      receipts.every((r) => r.sha256 !== hash),
      'Duplicate capture',
    );
    const path = id + '.png';
    files[path] = data;
    await writeFile(join(directory, path), data);
    receipts.push({ path, width, height, sha256: hash, gpu, ...(live ? { hud } : {}) });
    console.log('✓', path, live ? hud.clock + ' ' + hud.level : '', data.length);
  }
  const first = await pilot('Orbit', false);
  const host = first.page;
  await record(first, '01-hangar');
  await host.getByRole('button', { name: /^Fighters,/i }).click();
  await host.getByRole('group', { name: 'Fighter roster' }).waitFor();
  await record(first, '02-fighters');
  await host.keyboard.press('Escape');
  await host.getByRole('button', { name: /how to play/i }).click();
  await host.getByRole('tab', { name: 'Enemies' }).click();
  await record(first, 'field-guide');
  await host.keyboard.press('Escape');
  await host.getByRole('button', { name: /play with friends/i }).click();
  await host.getByRole('button', { name: /host a lobby/i }).click();
  const room = await host.locator('.lobby-code').innerText();
  const second = await pilot('Lyra', true);
  const guest = second.page;
  await guest.getByRole('button', { name: /play with friends/i }).tap();
  await guest.getByLabel('Room code').fill(room);
  await guest.getByRole('button', { name: 'Join', exact: true }).tap();
  await guest.getByRole('button', { name: 'LASH', exact: true }).tap();
  await guest.locator('.lobby-chars [aria-label="LASH"][aria-pressed="true"]').waitFor();
  await guest.getByRole('button', { name: /ready up/i }).tap();
  await host.getByRole('button', { name: /start run/i }).click();
  const pilots = [first, second];
  await Promise.all(pilots.map(async ({ page }) => page.locator('.proto-card').first().waitFor()));
  await record(first, '03-protocols');
  for (const { page } of pilots) {
    const cards = page.locator('.proto-card'),
      options = await cards.allTextContents();
    const preferred = options.findIndex((s) => /momentum|vampiric|bulwark/i.test(s));
    await cards.nth(Math.max(0, preferred)).click();
  }
  await Promise.all(
    pilots.map(({ page }) =>
      page.locator('.protocol-dialog').waitFor({ state: 'detached', timeout: 3000 }),
    ),
  );
  // Wait for real formations and the finale. Optional late shots are
  // omitted if the pilots fall or the boss goes down before entering view.
  const captures = [
    [19, 0, '04-first-wave'],
    [31, 1, '05-mobile'],
    [48, 0, '06-squad'],
    [69, 1, '07-mobile-volley'],
    [124, 0, '08-horde'],
    [187, 0, '09-crossfire'],
    [244, 1, '10-mobile-swarm'],
    [362, 0, '11-sixth-minute'],
    [427, 0, '12-late-wave'],
    [483, 0, '13-corruption'],
    [493, 0, '14-finale'],
  ];
  const start = Date.now();
  // Complete the run even if both boss portraits were already captured.
  for (;;) {
    if (Date.now() - start > 670000)
      throw Error(
        'Gameplay capture stalled ' +
          JSON.stringify(await Promise.all(pilots.map((p) => p.page.evaluate(observe)))),
      );
    const readings = await Promise.all(pilots.map((p) => p.page.evaluate(observe)));
    if (readings[0].celebrating) {
      await record(first, '15-victory');
      break;
    }
    if (readings.some((r) => r.finished)) {
      assert.ok(files['08-horde.png'], 'Party fell before the required captures');
      break;
    }
    const [time, i, id] = captures[0] ?? [];
    for (let at = 0; at < pilots.length; at++) {
      const p = pilots[at],
        info = readings[at];
      if (info.dialog) {
        if (p.key) {
          await p.page.keyboard.up(p.key);
          p.key = '';
        }
        continue;
      }
      let key = commands[Math.floor(info.time / 2.5) % commands.length] ?? '';
      // Follow the same edge marker players see. Fly a little farther once
      // the boss enters view so a portrait includes the whole silhouette.
      let direction = info.rescue ?? (info.time >= 480 ? info.bossHeading : null);
      // Use the visible teammate pointer to frame both fighters on a phone.
      // If our paths cross, steer apart before taking the portrait.
      if (!direction && at === 1 && i === 1 && info.time >= time - 1 && info.wing) {
        if (Math.hypot(...info.wing) < 170) direction = info.wing.map((d) => -d);
        else if (!info.separated) direction = info.wing;
      }
      if (direction) {
        const [dx, dy] = direction;
        const x = Math.abs(dx),
          y = Math.abs(dy);
        if (x < 26 && y < 33) key = info.rescue ? '' : 'KeyS';
        else if (x > y) key = dx > 0 ? 'KeyD' : 'KeyA';
        else key = dy > 0 ? 'KeyS' : 'KeyW';
        p.followUntil = info.rescue ? 0 : Date.now() + 480;
      } else if (info.bossVisible && Date.now() < p.followUntil) key = p.key;
      if (key !== p.key) {
        if (p.key) await p.page.keyboard.up(p.key);
        if (key) await p.page.keyboard.down(key);
        p.key = key;
      }
      if (info.ready) await p.page.keyboard.press('Space');
    }
    const subject = readings[i];
    if (
      subject &&
      subject.time >= time &&
      !subject.dialog &&
      !subject.warning &&
      (i !== 1 || subject.separated || subject.time >= time + 6) &&
      (time < 480 || subject.bossVisible) &&
      readings.every((r) => r.hp > 0)
    ) {
      await record(pilots[i], id, true);
      captures.shift();
    }
    await host.waitForTimeout(100);
  }
  await Promise.all(pilots.map(({ page }) => page.close()));
  assert.deepEqual(errors, []);
  files['GeoFighters.md'] = await readFile('docs/PRESS.md');
  for (const shape of ['wide', 'portrait', 'square']) {
    const path = 'key-art-' + shape + '.png';
    files[path] = await readFile(join(directory, path));
  }
  files['share.jpg'] = await readFile(join(out, 'icons/share.jpg'));
  const manifest = {
    game: 'GeoFighters',
    version,
    webArchiveSHA256: digest,
    engine: browser.version(),
    capture:
      'Real-time private game, production HUD, high quality, two players. The guest profile has Lash unlocked. Keyboard steering and automatic upgrade selection. Desktop camera 115%, phone 105%.',
    screenshots: receipts,
  };
  files['captures.json'] = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
  const bytes = zipSync(files, { level: 0 });
  const check = unzipSync(bytes);
  for (const [path, data] of Object.entries(files)) assert.ok(data.equals(check[path]));
  const name = 'geofighters-' + version + '-press.zip';
  await writeFile(join(directory, 'captures.json'), files['captures.json']);
  await writeFile(join('releases', name), bytes);
  await writeFile(join('releases', 'PRESS-SHA256SUMS'), sha(bytes) + '  ' + name + '\n');
  console.log('✓ Press archive verified', name, bytes.length, 'bytes');
}
