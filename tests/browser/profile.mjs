/** Production UI on a temporary leaderboard. All interactions use real controls. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { withGame } from './harness.mjs';

await withGame(
  async ({ open, shot, game }) => {
    const url = 'http://127.0.0.1:' + game.server.address().port + '/leaderboard';
    const sample = {
      name: 'Gold',
      level: 12,
      kills: 221,
      character: 'cypher',
      victory: false,
      time: 238,
    };
    async function submit(data) {
      const response = await fetch(url, {
        method: 'POST',
        body: JSON.stringify({ ...sample, ...data }),
      });
      assert.equal(response.status, 200);
    }
    const player = await open('New player', { debug: false });
    const button = (name) => player.getByRole('button', { name, exact: true });
    const tab = (name) => player.getByRole('tab', { name, exact: true });
    const slider = (name) => player.getByRole('slider', { name, exact: true });
    await button('Settings').click();
    await slider('Sound effects').press('Home');
    await tab('Audio').press('ArrowRight');
    await slider('Camera zoom').press('End');
    const flashes = player.getByRole('switch', { name: 'Reduce flashes' });
    await flashes.click();
    assert.equal(
      await player.evaluate(
        () =>
          document.documentElement.hasAttribute('data-reduce-flashes') &&
          !document.documentElement.hasAttribute('data-reduce-motion'),
      ),
      true,
    );
    await player.getByRole('switch', { name: 'Reduce motion' }).click();
    await player.waitForFunction(() => document.documentElement.hasAttribute('data-reduce-motion'));
    await shot(player, 'display');
    await tab('Controls').click();
    const assist = player.getByRole('radiogroup', { name: 'Auto-pick upgrades' });
    const mode = (label) => assist.getByRole('radio', { name: label, exact: true });
    await mode('Off').press('ArrowRight');
    assert.ok(await mode('Owned').evaluate((el) => el === document.activeElement));
    await player.keyboard.press('ArrowRight');
    assert.equal(await mode('All').getAttribute('aria-checked'), 'true');
    await shot(player, 'assist');
    await button('Done').click();
    await player.reload();
    await button('Settings').click();
    assert.equal(await slider('Sound effects').inputValue(), '0');
    await tab('Audio').press('ArrowRight');
    assert.equal(await slider('Camera zoom').inputValue(), '120');
    assert.equal(
      await player.getByRole('switch', { name: 'Reduce motion' }).getAttribute('aria-checked'),
      'true',
    );
    await tab('Controls').click();
    assert.equal(await mode('All').getAttribute('aria-checked'), 'true');
    assert.equal(
      await player.evaluate(() => document.documentElement.hasAttribute('data-reduce-flashes')),
      true,
    );
    await button('Reset defaults').click();
    assert.equal(
      await player.evaluate(() => document.documentElement.hasAttribute('data-reduce-flashes')),
      false,
    );
    assert.equal(await mode('Off').getAttribute('aria-checked'), 'true');
    await tab('Display').click();
    assert.equal(await slider('Camera zoom').inputValue(), '100');
    await player.keyboard.press('Escape');
    console.log(
      '✓ Effects volume, independent motion and flash reduction, zoom, keyboard tab selection, reload and reset',
    );
    await button('Records').click();
    await tab('Unlocks').press('End');
    await player.getByText(/no runs posted/i).waitFor();
    await player.keyboard.press('Escape');
    await submit({});
    await submit({ name: 'Ace', character: 'ghost', time: 500, victory: true, kills: 20000 });
    await submit({ name: 'Orbit', character: 'lash', time: 534, kills: 12345 });
    await player.route(
      '**/leaderboard?limit=*',
      (route) => route.fulfill({ json: { unavailable: true } }),
      { times: 1 },
    );
    await button('Records').click();
    await button('Retry').click();
    const rows = player.locator('.lb-row');
    await rows.nth(2).waitFor();
    assert.equal(await rows.first().locator('.lb-name').innerText(), 'Ace');
    assert.equal(await rows.first().locator('strong').innerText(), '27,000');
    await shot(player, 'board');
    await submit({ name: 'Eclipse', time: 720, kills: 60000, victory: true, character: 'flux' });
    await player.keyboard.press('Escape');
    await button('Records').click();
    await rows.nth(3).waitFor();
    assert.equal(await rows.first().locator('.lb-name').innerText(), 'Eclipse');
    for (const [width, height] of [
      [390, 844],
      [844, 390],
      [320, 568],
    ]) {
      await player.setViewportSize({ width, height });
      await player.waitForTimeout(210);
      await shot(player, 'board-' + width);
      assert.ok(
        await player.evaluate(() =>
          [...document.querySelectorAll('.lb-row')].every(
            (e) => e.scrollWidth <= e.clientWidth + 2,
          ),
        ),
      );
    }
    await player.keyboard.press('Escape');
    console.log(
      '✓ Empty board, bad response and retry, scoreboard ordering, refresh and narrow screens',
    );
    const sharing = (name) =>
      player
        .getByRole('radiogroup', { name: 'Score sharing' })
        .getByRole('radio', { name, exact: true });
    async function profileTab() {
      await button('Settings').click();
      await tab('Profile').click();
    }
    await profileTab();
    assert.equal(await sharing('Anonymous').getAttribute('aria-checked'), 'true');
    await sharing('Off').click();
    await button('Reset defaults').click();
    assert.equal(await sharing('Off').getAttribute('aria-checked'), 'true');
    await player.evaluate(() => {
      localStorage.setItem('geo_server_url', 'http://127.0.0.1:7860');
      localStorage.setItem('geo_party_v2', 'device-only');
    });
    const [download] = await Promise.all([
      player.waitForEvent('download'),
      button('Export save').click(),
    ]);
    const backup = JSON.parse(await readFile(await download.path(), 'utf8'));
    assert.equal(backup.data.geo_player_name, 'New player');
    for (const k of [
      'geo_server_url',
      'geo_party_v2',
      'geofighters_settings',
      'geo_save_synced_at',
    ])
      assert.ok(!(k in backup.data));
    const sendFile = (value) =>
      player.getByLabel('Choose a save file').setInputFiles({
        name: 'pilot.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(value)),
      });
    await sendFile({
      ...backup,
      data: { ...backup.data, geo_server_url: 'https://invalid.example' },
    });
    await player.getByText(/choose a valid GeoFighters save/i).waitFor();
    const restored = {
      ...backup,
      data: {
        ...backup.data,
        geo_player_name: 'Skye',
        geo_credits: '641',
        geo_lifetime_stats: JSON.stringify({ runs: 12, kills: 136, wins: 2 }),
      },
    };
    await sendFile(restored);
    await button('Replace save').waitFor();
    await shot(player, 'profile-confirm-320');
    assert.equal(
      await player
        .locator('button:focus')
        .innerText()
        .then((s) => s.toLowerCase()),
      'cancel',
    );
    await button('Cancel').click();
    assert.equal(
      await player.evaluate(() => localStorage.getItem('geo_player_name')),
      'New player',
    );
    await sendFile(restored);
    await Promise.all([player.waitForEvent('domcontentloaded'), button('Replace save').click()]);
    await profileTab();
    assert.deepEqual(
      await player.evaluate(() => [
        localStorage.getItem('geo_player_name'),
        localStorage.getItem('geo_credits'),
        localStorage.getItem('geo_server_url'),
      ]),
      ['Skye', '641', 'http://127.0.0.1:7860'],
    );
    assert.equal(await sharing('Off').getAttribute('aria-checked'), 'true');
    await shot(player, 'profile-320');
    await button('Previous save').click();
    await Promise.all([player.waitForEvent('domcontentloaded'), button('Replace save').click()]);
    await profileTab();
    assert.equal(
      await player.evaluate(() => localStorage.getItem('geo_player_name')),
      'New player',
    );
    assert.equal(
      await player.evaluate(() => localStorage.getItem('geo_credits')),
      backup.data.geo_credits,
    );
    await player.evaluate(() => {
      localStorage.removeItem('geo_server_url');
      localStorage.removeItem('geo_party_v2');
    });
    console.log(
      '✓ Private scores, safe save export, invalid-file rejection, import confirmation, reload and undo',
    );
    await tab('Controls').click();
    await mode('All').click();
    await button('Done').click();
    await player.locator('.play-cta').click();
    await player.locator('.onb-skip').click();
    await player.locator('.proto-card').first().click();
    await player.waitForFunction(
      () => Number(document.querySelector('.level')?.textContent.match(/\d+/)?.[0]) >= 2,
      null,
      { timeout: 45000 },
    );
    assert.equal(await player.locator('.choice-card').count(), 0);
    await shot(player, 'auto-picked');
    console.log(
      '✓ Keyboard auto-pick selection, save, reset and first solo level on a 320px screen',
    );
    await player.close();

    const phone = await open('Manual', {
      debug: false,
      touch: true,
      viewport: { width: 320, height: 568 },
    });
    await phone.locator('.play-cta').tap();
    await phone.locator('.onb-skip').tap();
    await phone.locator('.proto-card').first().tap();
    const quick = phone.getByRole('switch', { name: /auto-level owned gear/i });
    await quick.waitFor({ timeout: 45000 });
    assert.equal(await quick.getAttribute('aria-checked'), 'false');
    const offered = phone.locator('.upgrade-dialog [data-choice]');
    const original = await offered.allTextContents();
    assert.ok(original.length > 0);
    await quick.tap();
    assert.equal(await quick.getAttribute('aria-checked'), 'true');
    await quick.press('Enter');
    assert.equal(await quick.getAttribute('aria-checked'), 'false');
    await quick.tap();
    await shot(phone, 'quick-owned');
    assert.deepEqual(await offered.allTextContents(), original);
    await phone.keyboard.press('1');
    await quick.waitFor({ state: 'detached' });
    await phone.keyboard.press('Escape');
    await phone.getByRole('button', { name: 'Settings', exact: true }).tap();
    await phone.getByRole('tab', { name: 'Controls' }).tap();
    const picked = phone.getByRole('radiogroup', { name: 'Auto-pick upgrades' });
    assert.equal(
      await picked.getByRole('radio', { name: 'Owned' }).getAttribute('aria-checked'),
      'true',
    );
    await picked.getByRole('radio', { name: 'Off' }).tap();
    assert.equal(
      await phone.evaluate(
        () => JSON.parse(localStorage.getItem('geofighters_settings')).upgradeAssist,
      ),
      'manual',
    );
    console.log(
      '✓ The upgrade switch preserved the open draft, accepted keyboard input and synced with Settings',
    );
  },
  { release: true },
);
