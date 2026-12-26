/** Earn access through a real result settlement. Use the QA clock only to
 * approach extraction and force the first hazard, never to apply rewards. */
import assert from 'node:assert/strict';
import { withGame, startParty } from './harness.mjs';

const floor = () => {
  const scene = world.with('isLocalPlayer').first.transform.parent;
  return scene.children.filter((o) => o.name.endsWith('-floor')).map((o) => o.name);
};

await withGame(async ({ open, shot }) => {
  const host = await open('Pilot', { viewport: { width: 1440, height: 900 }, quality: 'high' });
  await host.emulateMedia({ reducedMotion: 'no-preference' });
  async function capture(p, id) {
    await p.waitForTimeout(460);
    await shot(p, id);
  }
  const arenaButton = host.getByRole('button', { name: /choose arena/i });
  await arenaButton.click();
  assert.equal(await host.locator('button.deck.locked').count(), 1);
  await capture(host, 'locked');
  await host.keyboard.press('Escape');
  await host.locator('.play-cta').click();
  await host.locator('.onb-skip').click();
  await host.locator('.proto-card').first().click();
  await host.waitForFunction(() => uiState.gameTime > 0.35);
  assert.deepEqual(await host.evaluate(floor), ['pit-floor']);
  await host.evaluate(() => __coop.chest.resetGameTime(599.65));
  await host.getByRole('button', { name: /victory.*arena secured/i }).waitFor();
  await host.keyboard.press('Tab');
  assert.equal(await host.locator('.victory-reveal:focus').count(), 1);
  await host.keyboard.press('Enter');
  await host.locator('.choice.extract').waitFor({ timeout: 1000 });
  assert.equal(await host.locator('.payout-total').count(), 0);
  await host.locator('.choice.extract').click();
  await host.locator('.payout-total').waitFor();
  assert.equal(await host.locator('.victory-reveal').count(), 0);
  await host.getByRole('button', { name: /main menu/i }).click();
  await arenaButton.click();
  const core = host.getByRole('button', { name: 'Data Core', exact: true });
  await core.waitFor();
  assert.equal(await core.isEnabled(), true);
  await capture(host, 'choice');
  await core.click();
  await host.reload();
  await host.getByRole('button', { name: /choose arena, data core/i }).waitFor();
  assert.equal(await host.evaluate(() => localStorage.getItem('geo_arena')), 'data_core');
  await capture(host, 'core-menu');
  console.log('✓ First extraction unlocks Data Core and selection survives reload');
  await host.getByRole('button', { name: /play with friends/i }).click();
  await host.getByRole('button', { name: /host a lobby/i }).click();
  const room = await host.locator('.lobby-code').innerText();
  const guest = await open('Wing', { room, touch: true, viewport: { width: 844, height: 390 } });
  await guest.emulateMedia({ reducedMotion: 'no-preference' });
  const both = (fn) => Promise.all([host, guest].map(fn));
  await both((p) => p.waitForFunction(() => uiState.arenaId === 'data_core'));
  await startParty(host, [guest]);
  const fields = await both((p) => p.evaluate(floor));
  assert.deepEqual(fields, [['data-core-floor'], ['data-core-floor']]);
  await host.evaluate(() => {
    for (const p of world.with('isPlayer')) {
      p.xpMax = 900000;
      p.invulnTimer = 0;
      // Isolate a single impact from Vampiric Cache's per-frame healing.
      p.stats.recovery = 0;
    }
    __fireEvent('strike');
  });
  const danger = () => uiState.hazardWarning.startsWith('Leave the circle');
  await both((p) => p.waitForFunction(danger));
  const getStats = () =>
    Array.from(world.with('isPlayer'), (p) => ({
      id: p.connectionId,
      hp: p.health.current,
      armor: p.stats?.armor,
      local: !!p.isLocalPlayer,
    })).sort((a, b) => a.id.localeCompare(b.id));
  const first = await host.evaluate(getStats);
  const marks = await both((p) => p.evaluate(() => __coop.events.captureMapEvents().live.marks));
  assert.deepEqual(marks[0], marks[1]);
  // Pilot two starts left of the host. Measure the warning at the boundary,
  // while the screenshots are encoded, instead of after a fixed flight.
  await guest.keyboard.down('KeyA');
  try {
    await Promise.all([
      both((p) => shot(p, p === host ? 'strike' : 'strike-mobile')),
      guest.waitForFunction(() => world.with('isLocalPlayer').first.position.x < -7),
      guest
        .waitForFunction(() => uiState.hazardWarning === '')
        .then(async () => {
          assert.equal(await host.evaluate(danger), true, 'Guest must leave before impact');
        }),
    ]);
  } finally {
    await guest.keyboard.up('KeyA');
  }
  await both((p) => p.waitForFunction(() => !__coop.events.captureMapEvents().live));
  const after = await host.evaluate(getStats);
  const client = await guest.evaluate(getStats);
  for (let i = 0; i < 2; i++) {
    assert.equal(after[i].id, first[i].id);
    const lost = first[i].hp - after[i].hp;
    // Bulwark and Momentum change the damage taken in opposite directions.
    const expected = first[i].local ? Math.round(20 - first[i].armor) : 0;
    assert.equal(lost, expected, 'Unexpected strike damage ' + lost);
    assert.equal(after[i].hp, client[i].hp);
  }
  console.log('✓ Guests join the host’s map, dodge the same strike and see one authoritative hit');
  await both((p) => capture(p, p === host ? 'core' : 'core-mobile'));
  // The host owns the boss. Every connected pilot gets the win bonus, even if downed.
  await host.evaluate(() => {
    for (const p of world.with('isPlayer')) p.invulnTimer = 100;
    __coop.chest.resetGameTime(480.05);
  });
  await both((p) => p.waitForFunction(() => !!world.with('isBoss').first));
  // Exercise the real remote mirror and its projected CSS label. The boss
  // stays alive while moving from beyond the right edge back into view.
  await host.evaluate(() => world.with('isBoss').first.position.set(58, 0.5, 0));
  await both((p) =>
    p.waitForFunction(() => {
      const cue = document.querySelector('.boss-bearing:not([hidden])');
      const tag = cue?.querySelector('.tag');
      if (!tag || cue.getAttribute('aria-label') !== 'Boss off screen, right') return false;
      const box = tag.getBoundingClientRect();
      return (
        box.left > innerWidth * 0.65 &&
        box.right <= innerWidth &&
        box.top >= 0 &&
        box.bottom <= innerHeight &&
        getComputedStyle(tag, '::after').transform !== 'none'
      );
    }),
  );
  await host.evaluate(() => world.with('isBoss').first.position.set(3, 0.5, 2));
  await both((p) => p.waitForFunction(() => !!document.querySelector('.boss-bearing[hidden]')));
  console.log('✓ Host and guest see a directional cue only for the off-screen boss');
  const balances = await host.evaluate(() => {
    const entries = Array.from(world.with('isPlayer'), (p) => [p.connectionId, p.runCredits ?? 0]);
    world.with('isBoss').first.health.current = 0;
    for (const p of world.with('isPlayer')) if (!p.isLocalPlayer) p.health.current = 0;
    return Object.fromEntries(entries);
  });
  await both((p) =>
    p.waitForFunction(() => uiState.isVictory && uiState.gameState === 'GAME_OVER'),
  );
  const payouts = await both((p) =>
    p.evaluate(() => ({
      id: uiState.peerId,
      coins: uiState.creditsCollected,
      time: uiState.gameTime,
    })),
  );
  for (const p of payouts) assert.ok(p.coins >= balances[p.id] + 200, 'Missing boss reward');
  assert.ok(Math.abs(payouts[0].time - payouts[1].time) < 0.1);
  await both((p) => p.getByRole('button', { name: /victory.*boss destroyed/i }).waitFor());
  await both(async (p) => {
    await p.waitForTimeout(780);
    await shot(p, p === host ? 'purge' : 'purge-mobile');
  });
  await guest.locator('.victory-reveal').tap();
  await guest.locator('.payout-total').waitFor();
  await host.locator('.payout-total').waitFor();
  assert.deepEqual(
    await both((p) => p.evaluate(() => uiState.creditsCollected)),
    payouts.map((p) => p.coins),
  );
  console.log(
    '✓ Keyboard and touch can skip their own victory reveal. The host advanced automatically.',
  );
  await both((p) => capture(p, p === host ? 'victory' : 'guest-victory'));
  await guest.getByRole('button', { name: /main menu/i }).click();
  await guest.getByRole('button', { name: /choose arena, the pit/i }).waitFor();
  await guest.getByRole('button', { name: /choose arena/i }).click();
  assert.equal(
    await guest.getByRole('button', { name: 'Data Core', exact: true }).isEnabled(),
    true,
  );
  await guest.close();
  await host.getByRole('button', { name: /main menu/i }).click();
  await host.getByRole('button', { name: /choose arena, data core/i }).waitFor();
  const profile = () => ({
    fighter: uiState.selectedCharacter,
    corruption: uiState.corruption,
    arena: uiState.arenaId,
  });
  const saved = await host.evaluate(profile);
  await host.emulateMedia({ reducedMotion: 'reduce' });
  await host.locator('button.daily').click();
  await host.waitForFunction(() => uiState.isDailyRun && uiState.gameTime > 0.45);
  assert.deepEqual(await host.evaluate(floor), ['pit-floor']);
  await host.evaluate(() => __coop.chest.resetGameTime(599.7));
  await host.waitForFunction(() => uiState.showVictoryChoice);
  assert.equal(await host.locator('.victory-reveal').count(), 0);
  await host.locator('.choice.extract').click();
  await host.waitForFunction(() => uiState.gameState === 'GAME_OVER' && uiState.lastDailyScore > 0);
  await host.getByRole('button', { name: /main menu/i }).click();
  await host.locator('.play-cta:enabled').waitFor();
  assert.deepEqual(await host.evaluate(profile), saved);
  assert.equal(await host.locator('button.daily').isEnabled(), false);
  console.log('✓ Shared win, downed guest bonus, individual arena choice and daily restore');
  await host.close();

  const phone = await open('Mobile', { touch: true, viewport: { width: 390, height: 844 } });
  for (const [width, height] of [
    [390, 844],
    [844, 390],
    [568, 320],
    [320, 568],
  ]) {
    await phone.setViewportSize({ width, height });
    const picker = phone.getByRole('button', { name: /choose arena/i });
    await capture(phone, 'menu-' + width);
    await picker.tap();
    await capture(phone, 'select-' + width);
    const bounds = await phone.evaluate(() => {
      const el = document.querySelector('.decks');
      return { width: el.clientWidth, content: el.scrollWidth, viewport: window.innerWidth };
    });
    assert.ok(
      bounds.width >= 200 && bounds.content <= bounds.width + 2 && bounds.width <= bounds.viewport,
      JSON.stringify(bounds),
    );
    await phone.locator('button.deck.selected').tap();
    await phone.locator('.decks').waitFor({ state: 'hidden' });
  }
  console.log('✓ Arena picker supports portrait, landscape and small touch screens');
});
