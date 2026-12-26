/** Exercise the browser's polling and focus path with a simulated standard
 * controller. Test scaffolding arranges a level, a charged meter and a door. */
import assert from 'node:assert/strict';
import { withGame, startParty } from './harness.mjs';
import { attach, press } from './controller.mjs';

async function stick(page, x, y = 0) {
  await page.evaluate(
    ([x, y]) => {
      window.testPad.axes = [x, y];
    },
    [x, y],
  );
}
await withGame(async ({ open, shot }) => {
  const page = await open('Pad', { initialise: attach });
  const pad = (button) => press(page, button);
  await pad(0);
  await page.locator('.onb-skip').waitFor();
  await pad(1);
  await page.locator('.proto-card').first().waitFor();
  await pad(15);
  await page.waitForFunction(() => document.activeElement?.matches('.proto-card'));
  await pad(15);
  await page.waitForFunction(
    () => document.activeElement === document.querySelectorAll('.proto-card')[1],
  );
  await shot(page, 'controller-cards');
  await pad(0);
  await page.waitForFunction(() => !uiState.showProtocolChoice && uiState.gameTime > 0.3);
  await page.evaluate(() => {
    const p = world.with('isLocalPlayer').first;
    p.invulnTimer = 60;
    p.xpMax = 8e5;
  });
  await stick(page, 0.6);
  await page.waitForFunction(
    () => Math.abs(world.with('isLocalPlayer').first.input.x - 0.5) < 0.001,
  );
  await stick(page, 1);
  await page.waitForFunction(() => world.with('isLocalPlayer').first.position.x > 1);
  await page.evaluate(() => {
    const p = world.with('isLocalPlayer').first;
    __coop.loot.awardXP(p, p.xpMax - p.xp);
  });
  await page.waitForFunction(() => uiState.showUpgrade);
  await page.waitForTimeout(450);
  assert.equal(await page.evaluate(() => document.activeElement?.matches('[data-choice]')), false);
  await stick(page, 0);
  await page.waitForTimeout(90);
  await pad(15);
  await page.locator('[data-choice]:focus').waitFor();
  await pad(0);
  await page.waitForFunction(() => !uiState.showUpgrade);
  await page.evaluate(() => {
    const p = world.with('isLocalPlayer').first;
    __coop.chest.spawnChest(p.transform.parent, p.position.x, p.position.z, 'epic');
  });
  await page.locator('.cache-dialog .continue-btn').waitFor();
  const pausedAt = await page.evaluate(() => uiState.gameTime);
  await page.waitForTimeout(450);
  await pad(0);
  await page.locator('.cache-dialog .continue-btn.ready').waitFor();
  assert.equal(await page.locator('.reward-row.revealed').count(), 5);
  assert.equal(await page.evaluate(() => uiState.gameTime), pausedAt);
  assert.equal(await page.evaluate(() => uiState.cacheFeed.length), 0);
  await shot(page, 'solo-jackpot');
  await pad(0);
  await page.waitForFunction((t) => !uiState.showChestCeremony && uiState.gameTime > t, pausedAt);
  console.log('✓ A solo jackpot paused the arena until the controller confirmed all five rewards');
  await page.evaluate(() => {
    uiState.overloadCharge = 100;
  });
  await pad(0);
  await page.waitForFunction(() => uiState.overloadActive);
  await pad(9);
  await page.waitForFunction(() => uiState.gameState === 'PAUSED');
  await pad(5);
  await page.locator('.pause-dialog button:focus').waitFor();
  await pad(9);
  await page.waitForFunction(() => uiState.gameState === 'PLAYING');
  console.log(
    '✓ Gamepad navigated the briefing, chose a protocol and upgrade, steered, fired and paused',
  );
  await page.evaluate(() => {
    const p = world.with('isLocalPlayer').first;
    p.position.set(0, 0.5, -56.8);
    p.velocity.set(0, 0, 0);
    p.transform?.position.copy(p.position);
    p.xpMax = 8e5;
  });
  await page.locator('.bp-btn.main').waitFor();
  await shot(page, 'controller-door');
  await pad(2);
  await page.waitForFunction(() => uiState.breach?.nodeId === 'depot_1');
  await page.locator('.b-rules-go').waitFor();
  await pad(0);
  await page.locator('.b-rules-go').waitFor({ state: 'hidden' });
  await page.evaluate(() => __coop.breach.resolveBreach('win'));
  await page.waitForFunction(() => !!uiState.dive);
  await stick(page, -1);
  await page.waitForFunction(() => world.with('isLocalPlayer').first.input.x < -0.9);
  await stick(page, 0);
  await pad(1);
  await page.waitForFunction(() => !uiState.dive && !uiState.breach);
  await stick(page, 1);
  await page.waitForFunction(() => world.with('isLocalPlayer').first.input.x > 0.9);
  await page.evaluate(() => {
    window.testPad.connected = false;
  });
  await page.waitForFunction(() => uiState.gameState === 'PAUSED' && !uiState.usingGamepad);
  assert.equal(await page.evaluate(() => world.with('isLocalPlayer').first.input.x), 0);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => uiState.gameState === 'PLAYING');
  await page.close();
  console.log('✓ Jack-in, briefing, dive movement, eject, unplug safety and keyboard fallback');

  const host = await open('Host', {
    initialise: () => {
      localStorage.setItem(
        'geofighters_settings',
        JSON.stringify({
          ...JSON.parse(localStorage.getItem('geofighters_settings') || '{}'),
          reduceFlashes: true,
        }),
      );
      Object.defineProperty(navigator, 'getGamepads', {
        value: () => {
          throw new DOMException('Disabled', 'SecurityError');
        },
      });
    },
  });
  await host.getByRole('button', { name: /play with friends/i }).click();
  await host.getByRole('button', { name: /host a lobby/i }).click();
  const room = await host.locator('.lobby-code').innerText();
  const guest = await open('Comet', { initialise: attach, room, relay: true });
  await guest.emulateMedia({ reducedMotion: 'no-preference' });
  await startParty(host, [guest]);
  await host.evaluate(() => {
    for (const p of world.with('isPlayer')) {
      p.invulnTimer = 45;
      p.xpMax = 1e6;
    }
  });
  await press(guest, 3);
  await host.getByLabel('Comet marked a position').waitFor();
  await host.evaluate(() => {
    const [pilot] = __coop.net.remotePlayers.values();
    pilot.health.current = 0;
  });
  await guest.waitForFunction(() => uiState.health.current === 0);
  await press(guest, 3);
  await host.getByLabel('Comet needs a revive').waitFor();
  await guest.waitForFunction(() => !!uiState.rescueTarget);
  await stick(guest, 0, 1);
  await host.waitForFunction(() => [...__coop.net.remotePlayers.values()][0].position.z > 1.5);
  assert.equal(await guest.evaluate(() => uiState.rescueTarget), null);
  await guest.evaluate(() => {
    window.testPad.connected = false;
  });
  await guest.waitForFunction(
    () => !uiState.usingGamepad && world.with('isLocalPlayer').first.input.y === 0,
  );
  assert.equal(await guest.evaluate(() => uiState.gameState), 'PLAYING');
  console.log(
    '✓ Guest sent a squad ping and moved on relay. Unplugging kept the party live, including with gamepad access blocked on the host',
  );
  await guest.evaluate(() => {
    window.testPad.axes = [0, 0];
    window.testPad.connected = true;
    window.dispatchEvent(new Event('gamepadconnected'));
  });
  await guest.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
  });
  await press(guest, 3);
  await guest.waitForFunction(() => uiState.health.current > 0 && uiState.rescueTarget === null);
  console.log(
    '✓ Y replaced a rally with a help call, stick movement took over and the pilot rejoined combat',
  );
  await host.evaluate(() => __coop.chest.resetGameTime(599.65));
  await guest.locator('.victory-reveal').waitFor();
  await host.locator('.payout-total').waitFor();
  assert.equal(await host.locator('.victory-reveal').count(), 0);
  await press(guest, 0);
  await guest.locator('.payout-total').waitFor({ timeout: 1000 });
  assert.equal(await guest.evaluate(() => uiState.gameState), 'GAME_OVER');
  console.log(
    '✓ Reduce flashes went straight to results. A single controller press skipped only the celebration.',
  );
});
