/** One guest is reading, another is moving and the host leaves during setup.
 * Let the actual timer expire and prove neither the clock nor shield ran early. */
import assert from 'node:assert/strict';
import { withGame } from './harness.mjs';
import { conditionRtc } from './netConditions.mjs';

await withGame(async ({ open, shot }) => {
  const host = await open('Orbit', { initialise: conditionRtc });
  await host.evaluate(() => {
    window.invites = [];
    Object.defineProperty(navigator, 'share', {
      value: async (data) => {
        window.invites.push(data);
        if (window.invites.length === 2) throw new DOMException('Cancelled', 'AbortError');
        if (window.invites.length === 3) throw new DOMException('Denied', 'NotAllowedError');
      },
    });
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
    history.replaceState(null, '', location.pathname + '?debug=1&token=private#secret');
  });
  await host.getByRole('button', { name: /play with friends/i }).click();
  await host.getByRole('button', { name: /host a lobby/i }).click();
  const room = await host.locator('.lobby-code').innerText();
  const invite = new URL(host.url());
  invite.search = '?join=' + room;
  invite.hash = '';
  const share = host.getByRole('button', { name: 'Share invite' });
  await host.setViewportSize({ width: 320, height: 640 });
  await share.click();
  const payload = await host.evaluate(() => window.invites[0]);
  assert.equal(payload.url, invite.href);
  assert.ok(payload.text.includes(room));
  assert.ok(await host.locator('.share').evaluate((row) => row.scrollWidth <= row.clientWidth + 1));
  await share.click();
  const manual = host.getByLabel('Select and copy invite');
  assert.equal(await manual.count(), 0, 'Cancelling a share must not trigger a copy');
  await share.click();
  assert.equal(await manual.inputValue(), invite.href);
  await host.getByRole('button', { name: /Copy room code/ }).click();
  assert.equal(await manual.inputValue(), room);
  await host.getByRole('button', { name: 'Copy invite' }).click();
  assert.equal(await manual.inputValue(), invite.href);
  await host.setViewportSize({ width: 1080, height: 680 });
  console.log(
    '✓ Narrow lobby shared only the invite, respected cancellation and handled clipboard denial',
  );
  const pilot = await open('Pilot', { room, initialise: conditionRtc });
  const reader = await open('Reader', {
    room,
    touch: true,
    relay: true,
    viewport: { width: 320, height: 640 },
  });
  for (const p of [pilot, reader]) await p.getByRole('button', { name: /ready up/i }).click();
  await host.getByRole('button', { name: /start run/i }).click();
  await reader.locator('.proto-card').first().waitFor();
  assert.equal(await reader.getByText(/Try Vampiric Cache/i).count(), 0);
  for (const p of [host, pilot]) await p.locator('.proto-card').first().click();
  await pilot.getByText('2/3 READY').waitFor({ timeout: 5000 });
  await reader.waitForFunction(() => uiState.launch?.ready === 2 && uiState.launch.seconds <= 18);
  await pilot.keyboard.press('g');
  await host.getByLabel('Pilot marked a position').waitFor({ timeout: 3000 });
  await host.getByLabel('Pilot marked a position').waitFor({ state: 'detached', timeout: 6500 });
  const remaining = await reader.evaluate(() => uiState.launch.seconds);
  const getX = () => pilot.evaluate(() => world.with('isLocalPlayer').first.position.x);
  const from = await getX();
  await pilot.keyboard.down('KeyD');
  await pilot.waitForFunction((x) => world.with('isLocalPlayer').first.position.x > x + 1, from);
  await pilot.keyboard.up('KeyD');
  await shot(pilot, 'launch-wait');
  await shot(reader, 'launch-read');
  for (const p of [pilot, reader]) {
    assert.deepEqual(
      await p.evaluate(() => [
        uiState.gameTime,
        uiState.menuShield,
        world.count('isEnemy'),
        world.count('isProjectile'),
      ]),
      [0, 15, 0, 0],
    );
  }
  console.log('✓ Players can move while the first wave, menu shield and score clock wait');
  await host.close();
  await pilot.waitForFunction(
    () => uiState.isHost && uiState.launch?.total === 2 && uiState.launch.ready === 1,
  );
  await reader.waitForFunction(() => uiState.launch?.total === 2);
  assert.ok((await reader.evaluate(() => uiState.launch.seconds)) <= remaining);
  await reader.waitForFunction(() => uiState.launch?.seconds <= 2);
  assert.deepEqual(
    await reader.evaluate(() => [
      uiState.gameTime,
      uiState.menuShield,
      uiState.showProtocolChoice,
      document.documentElement.scrollWidth <= innerWidth + 1,
    ]),
    [0, 15, true, true],
  );
  await reader.waitForFunction(
    () => !uiState.launch && uiState.gameTime > 0.6 && uiState.menuShield < 15,
  );
  await reader.locator('.proto-card').first().tap();
  await reader.waitForFunction(
    () => uiState.activeProtocolId && !uiState.showProtocolChoice && world.count('isEnemy') > 0,
  );
  console.log(
    '✓ Host handoff preserved the timer. A late pilot chose after the party launched and retained protection',
  );
});
