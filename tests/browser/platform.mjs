/** Browser-level checks for service worker registration, offline launch,
 * portal initialization and saves. No calls are made to a live ad SDK. */
import assert from 'node:assert/strict';
import { withGame } from './harness.mjs';

function mockPortal() {
  const events = (window.platformLog = []);
  const query = new URLSearchParams(location.search);
  let cloud = JSON.stringify({
    savedAt: Date.now() - 2000,
    data: {
      geo_credits: '612',
      geo_onboarded: '1',
      geo_player_name: 'Pilot',
      geo_arena: 'data_core',
      geo_unlocked_achievements: '["ach_win_arena"]',
      geo_party_v2: 'discard-me',
      geo_server: 'ignore',
      geo_selected_character: '"invalid"',
      geofighters_settings: '{}',
    },
  });
  // Simulate a provider that sends both a duplicate success and late failure.
  window.CrazyGames = {
    SDK: {
      async init() {
        if (query.has('late')) await new Promise((resolve) => setTimeout(resolve, 6500));
        events.push('init');
      },
      game: {
        loadingStart: () => events.push('loading'),
        loadingStop: () => events.push('loaded'),
        gameplayStart: () => events.push('play'),
        gameplayStop: () => events.push('stop'),
        settings: { muteAudio: true },
        happytime: () => events.push('win'),
      },
      ad: {
        hasAdblock: async () => false,
        requestAd(kind, callbacks) {
          events.push(kind);
          callbacks.adStarted();
          if (window.failNext) callbacks.adError();
          callbacks.adFinished();
          callbacks.adFinished();
          callbacks.adError();
        },
      },
      data: {
        getItem: () => cloud,
        setItem: (key, value) => {
          window.lastSave = JSON.parse(value);
          cloud = value;
          events.push('save');
        },
      },
    },
  };
}
await withGame(async ({ driver, url, shot }) => {
  const errors = [];
  const page = async () => {
    const p = await driver.newPage({
      serviceWorkers: 'allow',
      viewport: { width: 1000, height: 680 },
    });
    p.setDefaultTimeout(23000);
    p.on('pageerror', (error) => errors.push(error.message));
    return p;
  };
  const app = await page();
  await app.goto(url);
  await app.locator('.play-cta:enabled').waitFor();
  await app.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const files = await app.evaluate(async () =>
    Promise.all(
      (await caches.keys()).map(async (key) => (await (await caches.open(key)).keys()).length),
    ),
  );
  assert.ok(
    files.some((count) => count > 10),
    JSON.stringify(files),
  );
  await app.context().setOffline(true);
  await app.reload({ waitUntil: 'domcontentloaded' });
  await app.locator('.play-cta:enabled').click();
  await app.locator('.onb-skip').click();
  await app.locator('.proto-card').first().click();
  await app.locator('.hud-top time').waitFor();
  await app.waitForFunction(() =>
    document.querySelector('.hud-top time')?.textContent.includes('00:01'),
  );
  await shot(app, 'offline');
  await app.keyboard.press('p');
  await app.getByRole('button', { name: 'Save and quit' }).click();
  await app
    .locator('.play-cta:enabled')
    .filter({ hasText: /continue/i })
    .waitFor();
  await app.reload({ waitUntil: 'domcontentloaded' });
  await app.locator('.play-cta:enabled').click();
  await app.getByRole('button', { name: 'Resume run' }).click();
  await app
    .locator('.hud-top time')
    .filter({ hasText: /00:0[2-9]/ })
    .waitFor();
  await app.context().close();
  console.log(
    '✓ Offline launch, solo combat and checkpoint recovery after a second offline reload',
  );
  async function portal(query = '') {
    const p = await page();
    await p.route('https://sdk.crazygames.com/**', (route) =>
      route.fulfill({ body: '(' + mockPortal.toString() + ')()', contentType: 'text/javascript' }),
    );
    await p.goto(url + '?portal=crazygames&debug=1' + query);
    await p.locator('.play-cta:enabled').waitFor();
    return p;
  }
  const game = await portal();
  await game.waitForFunction(() => window.platformLog.includes('loaded'));
  assert.deepEqual(
    await game.evaluate(() => [
      uiState.credits,
      uiState.arenaId,
      uiState.playerName,
      localStorage.getItem('geo_party_v2'),
      localStorage.getItem('geo_server'),
      navigator.serviceWorker.controller,
    ]),
    [612, 'data_core', 'Pilot', null, null, null],
  );
  const play = async () => {
    await game.locator('.play-cta:enabled').click();
    await game.locator('.proto-card').first().click();
    await game.waitForFunction(() => uiState.gameTime > 0.25);
  };
  const die = () =>
    game.evaluate(() => {
      world.with('isLocalPlayer').first.health.current = 0;
    });
  await play();
  await die();
  await game.locator('.revive-btn').click();
  await game.waitForFunction(
    () => uiState.secondChanceUsed && uiState.health.current > 0 && uiState.gameState === 'PLAYING',
  );
  await die();
  await game.locator('.payout-total').waitFor();
  await game.getByRole('button', { name: 'Main menu' }).click();
  await game.locator('.play-cta:enabled').waitFor();
  const save = await game.evaluate(() => ({
    events: window.platformLog,
    snapshot: window.lastSave.data,
  }));
  assert.deepEqual(
    save.events.filter((e) => e !== 'save'),
    ['init', 'loading', 'loaded', 'play', 'rewarded', 'stop', 'midgame'],
  );
  assert.equal(save.snapshot.geo_arena, 'data_core');
  assert.ok(
    !(
      'geofighters_settings' in save.snapshot ||
      'geo_save_synced_at' in save.snapshot ||
      'geo_party_v2' in save.snapshot
    ),
  );
  await play();
  await game.evaluate(() => {
    window.failNext = true;
  });
  await die();
  await game.locator('.revive-btn').click();
  await game.locator('.payout-total').waitFor();
  assert.equal(await game.evaluate(() => uiState.health.current), 0);
  await game.getByRole('button', { name: 'Main menu' }).click();
  await game.locator('.play-cta:enabled').waitFor();
  assert.equal(
    await game.evaluate(() => window.platformLog.filter((e) => e === 'midgame').length),
    1,
  );
  await game.context().close();
  console.log(
    '✓ Simulated portal load, play, cloud save, ad completion, error, duplicate callbacks and cooldown',
  );
  const late = await portal('&late=1');
  await late.waitForFunction(() => window.platformLog.includes('init'));
  assert.deepEqual(
    await late.evaluate(() => [uiState.credits, uiState.arenaId, window.platformLog]),
    [0, 'pit', ['init']],
  );
  await late.context().close();
  console.log('✓ A delayed SDK cannot overwrite an active local profile');
  assert.deepEqual(errors, []);
});
