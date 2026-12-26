/** End-to-end browser tests. Debug hooks only arrange slow or exceptional events.
 * Movement, room management, transport, combat, rewards and menus use the shipped game. */
import assert from 'node:assert/strict';
import { withGame, startParty } from './browser/harness.mjs';

async function checkFirstDraft(page) {
  await page.getByText(/Try Vampiric Cache/i).waitFor();
  // Svelte queues the entrance animation after mounting the dialog.
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  await page.waitForFunction(() => {
    const panel = document.querySelector('.protocol-dialog');
    if (!panel || panel.querySelectorAll('.proto-card').length !== 3) return false;
    const inner = panel.querySelector('.panel-inner');
    const last = panel.querySelector('.proto-card:last-child')?.getBoundingClientRect();
    if (
      !inner ||
      Number(getComputedStyle(inner).opacity) < 0.99 ||
      !last ||
      last.bottom > innerHeight + 1
    )
      return false;
    return !panel
      .getAnimations({ subtree: true })
      .some(
        (a) => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime),
      );
  });
  const cards = await page.locator('.proto-card .proto-name').allTextContents();
  assert.equal(new Set(cards).size, 3);
  assert.equal(cards[0], 'VAMPIRIC CACHE');
}

async function badges(page, selector) {
  return page.locator(selector).evaluateAll((rows) =>
    rows
      .map((row) => {
        const n = Number(row.dataset.seat);
        const badge = row.querySelector('.seat-number');
        if (!badge || !badge.getBoundingClientRect().width || Number(badge.textContent) !== n)
          throw Error('Missing or inconsistent seat badge ' + n);
        return n;
      })
      .sort(),
  );
}

async function checkPilot(page, seat, others) {
  await page.locator('.anchor.local:not([hidden]) .pilot-brackets').waitFor();
  assert.deepEqual(await badges(page, '.vitals .health'), [seat]);
  assert.deepEqual(await badges(page, '.squad .mate'), others);
  assert.deepEqual(await badges(page, '.anchor.mate'), others);
  assert.equal(await page.locator('.anchor.local').getAttribute('data-seat'), String(seat));
}

await withGame(async ({ open, shot }) => {
  const first = await open('First launch', { debug: false, quality: null });
  assert.equal(await first.evaluate(() => Boolean(window.world || window.uiState)), false);
  await shot(first, 'menu');
  await first.locator('.play-cta').click();
  await first.locator('.onb-skip').click();
  const rule = first.locator('.proto-card').first();
  await checkFirstDraft(first);
  await shot(first, 'first-protocol');
  await first.keyboard.press('Escape');
  await rule.click();
  await first.locator('.proto-card').first().waitFor({ state: 'hidden' });
  await first.keyboard.press('KeyP');
  await first.getByRole('button', { name: /resume/i }).waitFor();
  await first.keyboard.press('Escape');
  await first.getByRole('button', { name: /resume/i }).waitFor({ state: 'hidden' });
  await first.close();
  console.log('✓ New player, tutorial, mandatory choice, pause and resume');

  const phone = await open('Mobile', { touch: true, viewport: { width: 390, height: 844 } });
  await phone.getByRole('button', { name: 'Settings', exact: true }).tap();
  await phone.getByRole('tab', { name: 'Controls' }).tap();
  await phone.getByRole('switch', { name: 'Left-handed layout' }).tap();
  await phone.getByRole('button', { name: 'Done', exact: true }).tap();
  await phone.reload();
  await phone.waitForFunction(() => document.body.classList.contains('inverted-controls'));
  await phone.locator('.play-cta').tap();
  await phone.locator('.onb-skip').tap();
  await checkFirstDraft(phone);
  await shot(phone, 'first-protocol-mobile');
  const other = await phone.evaluate(() => uiState.protocolChoices[1]);
  assert.ok(other && other !== 'vampiric_cache');
  await phone.locator('.proto-card').nth(1).tap();
  await phone.waitForFunction(() => uiState.gameTime > 0.5);
  assert.equal(await phone.evaluate(() => uiState.activeProtocolId), other);
  const touch = await phone.context().newCDPSession(phone);
  const point = (x) => ({ x, y: 545, id: 1 });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(135)] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(202)] });
  await phone.waitForFunction(() => world.with('isLocalPlayer').first.position.x > 0.7);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await phone.waitForFunction(() => world.with('isLocalPlayer').first.input.x === 0);
  await shot(phone, 'portrait');
  await phone.setViewportSize({ width: 844, height: 390 });
  await phone.evaluate(() => (uiState.overloadCharge = 100));
  const ability = phone.getByRole('button', { name: /activate overclock/i });
  await ability.waitFor();
  const rect = await ability.boundingBox();
  assert.ok(rect && rect.x + rect.width < 422, 'Left-handed ability is out of reach');
  const stick = { x: 620, y: 280, id: 1 };
  const thumb = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, id: 2 };
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [stick] });
  stick.x += 70;
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [stick] });
  await phone.waitForFunction(() => world.with('isLocalPlayer').first.input.x > 0.8);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [stick, thumb] });
  await phone.waitForFunction(() => uiState.overloadActive && uiState.overloadCharge === 0);
  assert.ok(await phone.evaluate(() => world.with('isLocalPlayer').first.input.x > 0.8));
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await phone.waitForFunction(() => world.with('isLocalPlayer').first.input.x === 0);
  await phone.close();
  console.log(
    '✓ Portrait steering, cancel, rotation and a left-thumb ability while steering with the right',
  );

  const host = await open('Host');
  await host.getByRole('button', { name: /play with friends/i }).click();
  await host.getByRole('button', { name: /host a lobby/i }).click();
  const code = await host.locator('.lobby-code').innerText();
  const direct = await open('Echo', { room: code });
  const fallback = await open('Atlas', { room: code, relay: true });
  const pilot = await open('Pilot', { room: code });
  await host.locator('.lobby-row[data-seat="4"]').waitFor();
  assert.deepEqual(await badges(host, '.lobby-row'), [1, 2, 3, 4]);
  await shot(host, 'lobby');
  await startParty(host, [direct, fallback, pilot]);
  await host.waitForFunction(
    () =>
      uiState.netTransport === 'mixed' &&
      __coop.net.netDebug.relayFrames > 0 &&
      __coop.net.netDebug.peerFrames > 0,
  );
  await fallback.waitForFunction(
    () => uiState.netTransport === 'relay' && __coop.net.netDebug.applied > 10,
  );
  await pilot.waitForFunction(
    () => uiState.netTransport === 'p2p' && __coop.net.netDebug.applied > 10,
  );
  await host.locator('.anchor.mate:not([hidden]) .tag').first().waitFor();
  assert.equal(await host.locator('.anchor.mate:not([hidden]) .tag').count(), 3);
  await checkPilot(host, 1, [2, 3, 4]);
  await shot(host, 'party');
  await fallback.keyboard.press('g');
  await Promise.all(
    [host, direct, fallback, pilot].map((p) =>
      p.locator('.anchor.ping:not([hidden]) .tag').first().waitFor(),
    ),
  );
  await shot(direct, 'rally');
  const { id, rule: chosen } = await pilot.evaluate(() => ({
    id: uiState.peerId,
    rule: uiState.activeProtocolId,
  }));
  await host.evaluate((id) => (__coop.net.remotePlayers.get(id).overcharge = 100), id);
  await pilot.waitForFunction(() => uiState.overloadCharge >= 100);
  await pilot.keyboard.press('Space');
  await host.waitForFunction((id) => __coop.net.remotePlayers.get(id).ultimateTime > 0, id);
  await pilot.waitForFunction(() => uiState.overloadActive);
  await pilot.keyboard.down('ArrowRight');
  await host.waitForFunction((id) => __coop.net.remotePlayers.get(id).position.x > 3.2, id);
  await pilot.keyboard.up('ArrowRight');
  await pilot.reload();
  await pilot.waitForFunction(
    ({ id, chosen }) =>
      window.uiState?.gameState === 'PLAYING' &&
      uiState.peerId === id &&
      !uiState.networkRecovery &&
      !uiState.showProtocolChoice &&
      uiState.activeProtocolId === chosen &&
      world.with('isLocalPlayer').first.position.x > 2.5,
    { id, chosen },
  );
  console.log(
    '✓ Direct and relay paths, guest ability, remote movement, reload and loadout restore',
  );
  await checkPilot(pilot, 4, [1, 2, 3]);
  const wounded = await direct.evaluate(() => uiState.peerId);
  await host.evaluate((id) => (__coop.net.remotePlayers.get(id).health.current = 0), wounded);
  await direct.waitForFunction(() => uiState.health.current === 0);
  await direct.keyboard.press('g');
  await host.waitForFunction(
    (id) => uiState.squadPings.some((p) => p.id === id && p.down),
    wounded,
  );
  await direct.waitForFunction(() => uiState.health.current > 0);
  const readings = await Promise.all(
    [direct, fallback, pilot].map((p) =>
      p.evaluate(() => ({
        transport: uiState.netTransport,
        rtt: uiState.netRtt,
        frames: __coop.net.netDebug.applied,
        invalid: __coop.net.netDebug.invalid,
      })),
    ),
  );
  assert.ok(readings.every((row) => !row.invalid && row.frames > 0));
  console.log('✓ Teammate revival. Loopback measurements', readings);
  const survivors = [direct, fallback, pilot];
  await host.close();
  await Promise.all(
    survivors.map((p) =>
      p.waitForFunction(
        () =>
          !uiState.networkRecovery &&
          uiState.lobby.players.some((p) => p.isHost && p.name !== 'Host') &&
          uiState.lobby.players.some((p) => p.online === false),
      ),
    ),
  );
  const owners = await Promise.all(survivors.map((p) => p.evaluate(() => uiState.isHost)));
  assert.equal(owners.filter(Boolean).length, 1);
  const successor = survivors[owners.indexOf(true)];
  const remaining = survivors.filter((p) => p !== successor);
  await successor.waitForFunction(() => __coop.net.netDebug.sent > 12);
  await successor.evaluate(() => {
    // A different finishing hit for each seat must reach its own results,
    // even if no final ordinary snapshot makes it across the network.
    for (const p of world.with('isPlayer')) {
      if (p.away) continue;
      p.invulnTimer = p.menuShield = 0;
      const source = p.playerName === 'Echo' ? 'shot' : p.playerName === 'Atlas' ? 'train' : 'wave';
      if (!__coop.combat.hitPlayer(p, 1000, 1, 0, 0, 0, source))
        throw Error('Expected a lethal hit for ' + p.playerName);
    }
  });
  await Promise.all(
    survivors.map((p) => p.waitForFunction(() => uiState.gameState === 'GAME_OVER')),
  );
  const times = await Promise.all(survivors.map((p) => p.evaluate(() => uiState.gameTime)));
  await successor.locator('.squad-row.me .seat-number').waitFor();
  assert.deepEqual(await badges(successor, '.squad-row'), [1, 2, 3, 4]);
  assert.ok(Math.max(...times) - Math.min(...times) < 0.1);
  const causes = await Promise.all(
    survivors.map((p) =>
      p.evaluate(() => {
        const list = JSON.parse(localStorage.getItem('geo_recent_runs'));
        if (
          list.length !== 1 ||
          list[0].mode !== 'coop' ||
          list[0].protocol !== uiState.activeProtocolId ||
          list[0].score !== uiState.score
        )
          throw Error('Invalid run history');
        return list[0].cause;
      }),
    ),
  );
  assert.deepEqual(causes, ['shot', 'train', 'wave']);
  console.log('✓ Each player received their own final hit, loadout and score exactly once');
  await successor.waitForFunction(() => {
    const panel = document.querySelector('.squad-row.me')?.closest('.panel-inner');
    return (
      panel &&
      getComputedStyle(panel).opacity === '1' &&
      getComputedStyle(panel.closest('.modal-root')).opacity === '1'
    );
  });
  await shot(successor, 'results');
  await successor.getByRole('button', { name: /return to lobby/i }).click();
  await Promise.all(
    survivors.map((p) =>
      p.waitForFunction(() => uiState.gameState === 'MENU' && uiState.lobby.players.length === 3),
    ),
  );
  await successor.locator('.lobby-row[data-seat="4"]').waitFor();
  assert.deepEqual(await badges(successor, '.lobby-row:not(.empty)'), [2, 3, 4]);
  assert.equal(await successor.locator('.lobby-row.empty').count(), 1);
  await startParty(successor, remaining);
  await checkPilot(pilot, 4, [2, 3]);
  console.log('✓ Seat numbers stayed distinct across reload, promotion, results and rematch');
  for (const p of survivors) {
    assert.equal(
      await p.evaluate(
        () => uiState.health.current > 0 && !uiState.overloadActive && !uiState.isGameOver,
      ),
      true,
    );
  }
  console.log('✓ Host transfer, shared results and fresh three-player rematch');
});
