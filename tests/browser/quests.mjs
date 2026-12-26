/** Claim the same three seeded goals across extractions and a reload. */
import assert from 'node:assert/strict';
import { withGame } from './harness.mjs';

function seed() {
  if (localStorage.getItem('geo_daily_quests')) return;
  localStorage.setItem(
    'geo_daily_quests',
    JSON.stringify({
      dateKey: new Date().toISOString().slice(0, 10),
      questIds: ['q_time_4', 'q_chests_2', 'q_win'],
      claimed: [],
    }),
  );
}

await withGame(async ({ open, shot, game }) => {
  const p = await open('Hunter', {
    initialise: seed,
    viewport: { width: 1100, height: 720 },
    touch: true,
  });
  async function start(first) {
    await p.locator('.play-cta').tap();
    if (first) await p.locator('.onb-skip').tap();
    await p.locator('.proto-card').first().tap();
    await p.waitForFunction(() => uiState.gameTime > 0.3);
  }
  async function extract() {
    await p.evaluate(() => __coop.chest.resetGameTime(599.7));
    await p.locator('.choice.extract').tap();
    await p.locator('.payout-total').waitFor();
    return p.evaluate(() => ({
      base: uiState.lastPayout.total,
      wallet: uiState.credits,
      paid: uiState.questRewards.map((q) => q.id),
      stats: JSON.parse(localStorage.getItem('geo_lifetime_stats')).creditsEarned,
      banked: Number(document.querySelector('.payout-total').innerText.replace(/\D/g, '')),
    }));
  }
  await start(true);
  await p.evaluate(() => {
    const me = world.with('isLocalPlayer').first;
    me.lastChest = 1;
    me.isInvulnerable = true;
    __coop.chest.resetGameTime(245);
  });
  await p.waitForFunction(() => uiState.gameTime > 245);
  await p.keyboard.press('p');
  await p.locator('.quests summary').tap();
  assert.ok((await p.locator('.quests').innerText()).includes('1 / 2'));
  assert.ok((await p.locator('.quests summary').innerText()).includes('1/3'));
  for (const [w, h] of [
    [1100, 720],
    [320, 568],
    [844, 390],
  ]) {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(370);
    const details = p.locator('.quests');
    await details.scrollIntoViewIfNeeded();
    assert.equal(await details.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
    await shot(p, 'objectives-' + w);
  }
  await p.getByRole('button', { name: /resume/i }).tap();
  await p.evaluate(() => (world.with('isLocalPlayer').first.lastChest = 2));
  const first = await extract();
  assert.deepEqual(first.paid.sort(), ['q_chests_2', 'q_time_4', 'q_win']);
  assert.equal(first.banked, first.base + 300);
  assert.equal(first.stats, first.banked);
  assert.equal(first.wallet, first.banked);
  assert.equal(await p.locator('.paid-quest').count(), 3);
  await p.setViewportSize({ width: 1100, height: 720 });
  await p.waitForTimeout(420);
  await shot(p, 'settlement');
  await p.reload();
  await start(false);
  const next = await extract();
  assert.deepEqual(next.paid, []);
  assert.equal(next.wallet, first.wallet + next.base);
  assert.equal(next.banked, next.base);
  assert.equal(next.stats, next.wallet);
  console.log(
    '✓ Three goals paid exactly once. Receipts, lifetime earnings and wallet match through a reload.',
  );

  // The server keeps the final result for a pilot who reloads before seeing it.
  // A pilot who was already paid must not collect it again.
  const host = await open('Payer');
  await host.getByRole('button', { name: /play with friends/i }).click();
  await host.getByRole('button', { name: /host a lobby/i }).click();
  const room = await host.locator('.lobby-code').innerText();
  const guest = await open('Payee', { room });
  await guest.getByRole('button', { name: /ready up/i }).click();
  await host.getByRole('button', { name: /start run/i }).click();
  const pair = [host, guest];
  await Promise.all(pair.map((page) => page.locator('.proto-card').first().click()));
  await Promise.all(pair.map((page) => page.waitForFunction(() => uiState.gameTime > 0.3)));
  await host.evaluate(() => __coop.chest.resetGameTime(599.7));
  await Promise.all(pair.map((page) => page.locator('.payout-total').waitFor()));
  const receipt = () =>
    guest.evaluate(() => ({
      credits: localStorage.getItem('geo_credits'),
      stats: localStorage.getItem('geo_lifetime_stats'),
      runs: localStorage.getItem('geo_recent_runs'),
    }));
  const settled = await receipt();
  assert.ok(Number(settled.credits) > 0);
  const { players } = game.party.rooms.get(room);
  const seat = players.get(await guest.evaluate(() => uiState.peerId));
  const dropped = seat.socket;
  dropped.conn.close();
  while (!seat.socket || seat.socket === dropped) await guest.waitForTimeout(50);
  await guest.waitForFunction(() => uiState.networkStatus !== 'reconnecting');
  assert.deepEqual(await receipt(), settled);
  await guest.reload();
  await guest.locator('.play-cta:enabled').waitFor();
  await guest.waitForTimeout(1500);
  assert.equal(await guest.locator('.payout-total').count(), 0);
  assert.deepEqual(await receipt(), settled);
  console.log('✓ A reconnect and reload on the co-op results screen paid the pilot once.');
});
