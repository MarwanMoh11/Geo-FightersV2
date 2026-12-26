/** Exercise the actual pause, quit, reload, choice, and single-use recovery
 * controls. Arrange a late battle only after checking the ordinary opening. */
import assert from 'node:assert/strict';
import { withGame } from './harness.mjs';

const key = 'geofighters_solo_v1';
const read = (page) => page.evaluate((key) => localStorage.getItem(key), key);
const action = (p, name) => p.getByRole('button', { name, exact: true });
const play = (p) => p.locator('.play-cta:enabled');
const clock = () => uiState.gameTime;
const paused = (p) => action(p, 'Save and quit').waitFor();
const pause = async (p) => {
  await p.keyboard.press('p');
  await paused(p);
};
await withGame(async ({ open, shot, driver }) => {
  const context = await driver.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  });
  const p = await open('Solo', { context });
  await play(p).tap();
  await p.locator('.onb-skip').tap();
  await p.locator('.proto-card').first().tap();
  await p.waitForFunction(() => uiState.gameTime > 1);
  await pause(p);
  const before = await p.evaluate(() => ({ t: uiState.gameTime, proto: uiState.activeProtocolId }));
  assert.equal(before.proto, 'vampiric_cache');
  await p.waitForTimeout(400);
  await shot(p, 'solo-pause');
  await action(p, 'Save and quit').tap();
  await play(p).waitFor();
  assert.match(await play(p).innerText(), /continue/i);
  assert.ok((await read(p))?.length > 40);
  await p.reload();
  await play(p).tap();
  await action(p, 'Resume run').waitFor();
  await p.waitForTimeout(360);
  await shot(p, 'continue-phone');
  await action(p, 'New run').tap();
  await action(p, 'Go back').tap();
  await action(p, 'Resume run').tap();
  await p.waitForFunction((t) => uiState.gameTime > t + 0.35, before.t);
  assert.equal(await p.evaluate(() => uiState.activeProtocolId), before.proto);
  assert.equal(await p.evaluate(() => uiState.party.length), 0);
  console.log(
    '✓ Pause, save, quit and reload restored a solo run, with no duplicate protocol or party',
  );
  await p.evaluate(() => {
    const p = world.with('isLocalPlayer').first;
    const scene = p.transform.parent;
    p.xpMax = 20000;
    p.invulnTimer = 6;
    p.kills = 87;
    p.runDamage = 4500;
    p.spentUpgrades = 4;
    p.level = 5;
    p.lastChest = 3;
    uiState.skeletonKeys = 2;
    uiState.runRerolls = 1;
    // Use the gameplay wallet. Writing only the HUD would let the next
    // real drop overwrite this amount before the checkpoint is taken.
    __coop.combat.awardCredits(p, 321);
    uiState.bannedUpgradeIds = ['pulse_repeater'];
    __coop.upgrade.debugGrantWeapon('emp_pulse_node');
    __coop.chest.spawnChest(scene, 17, 18, 'rare');
    __coop.anomaly.createAnomalyZone(scene, 'leak', -16, 10);
    __coop.chest.resetGameTime(480.8, 14);
    __coop.timeline.resumeTimeline(480.8);
  });
  await p.waitForFunction(() => uiState.gameTime > 481 && world.count('isBoss') === 1);
  await pause(p);
  const time = await p.evaluate(clock);
  const savedCredits = await p.evaluate(() => world.with('isLocalPlayer').first.runCredits);
  assert.ok(savedCredits >= 321);
  assert.equal(await p.evaluate(() => uiState.creditsCollected), savedCredits);
  const cooldown = await p.evaluate(() => __coop.chest.getChestCooldown());
  const payload = await read(p);
  assert.ok(payload?.length > 80);
  assert.equal(await p.evaluate(() => localStorage.getItem('geo_recent_runs')), null);
  await p.reload();
  await p.setViewportSize({ width: 844, height: 390 });
  await play(p).tap();
  await action(p, 'Resume run').waitFor();
  await p.waitForTimeout(400);
  await shot(p, 'continue-landscape');
  await action(p, 'Resume run').tap();
  await p.waitForFunction((t) => uiState.gameTime > t + 0.2, time);
  const restored = await p.evaluate(() => {
    const me = world.with('isLocalPlayer').first;
    return {
      boss: world.count('isBoss'),
      weapons: me.weaponSlots.map((s) => s.weaponId),
      guns: world.count('isWeapon'),
      hp: me.health.current,
      level: me.level,
      kills: me.kills,
      credit: uiState.creditsCollected,
      wallet: me.runCredits,
      keys: uiState.skeletonKeys,
      rerolls: uiState.runRerolls,
      banned: uiState.bannedUpgradeIds,
      chests: me.lastChest,
      loot: world.count('isChest'),
      zones: world.count('isAnomaly'),
      party: uiState.party.length,
    };
  });
  console.log('Restored', restored, 'checkpoint chars', payload.length);
  assert.ok(
    restored.boss === 1 &&
      restored.hp > 0 &&
      restored.level === 5 &&
      restored.kills >= 87 &&
      restored.credit >= savedCredits,
  );
  assert.equal(restored.wallet, restored.credit);
  const updated = await p.evaluate(() => {
    const pilot = world.with('isLocalPlayer').first;
    const balance = pilot.runCredits;
    const earned = __coop.combat.awardCredits(pilot, 2);
    return { balance, earned, wallet: pilot.runCredits, hud: uiState.creditsCollected };
  });
  assert.ok(updated.earned > 0);
  assert.equal(updated.wallet, updated.balance + updated.earned);
  assert.equal(updated.hud, updated.wallet);
  assert.ok(
    restored.weapons.includes('emp_pulse_node') && restored.guns === 2 && restored.party === 0,
  );
  assert.ok(cooldown > 11 && (await p.evaluate(() => __coop.chest.getChestCooldown())) > 10);
  assert.equal(restored.rerolls, 1);
  assert.equal(restored.keys, 2);
  assert.deepEqual(restored.banned, ['pulse_repeater']);
  assert.ok(restored.chests === 3 && restored.loot > 0 && restored.zones > 0);
  console.log('✓ Boss, chests, loadout, credits, rerolls, banishes and hazards restored');
  await pause(p);
  await action(p, 'Save and quit').tap();
  await play(p).tap();
  await action(p, 'New run').tap();
  await action(p, 'Replace run').tap();
  await p.locator('.proto-card').first().waitFor();
  assert.equal(await p.getByText(/Try Vampiric Cache/i).count(), 0);
  await p.locator('.proto-card').first().tap();
  await p.waitForFunction(() => uiState.gameTime > 0.2 && uiState.gameTime < 5);
  assert.equal(await read(p), null);
  assert.equal(await p.evaluate(() => world.count('isBoss')), 0);
  await pause(p);
  await action(p, 'Quit run').tap();
  await action(p, 'Keep playing').waitFor();
  await action(p, 'Quit run').tap();
  await play(p).waitFor();
  assert.equal(await read(p), null);
  await p.evaluate(
    ({ key, payload }) => localStorage.setItem(key, payload.slice(0, -12) + '____'),
    { key, payload },
  );
  await p.reload();
  await play(p).waitFor();
  assert.doesNotMatch(await play(p).innerText(), /continue/i);
  console.log('✓ Replacement and quit removed old runs. A damaged save did not block launch');

  await play(p).tap();
  await p.locator('.proto-card').first().tap();
  await p.waitForFunction(() => uiState.gameTime > 0.25);
  await p.evaluate(() => {
    const pilot = world.with('isLocalPlayer').first;
    pilot.xpMax = 999999;
    pilot.invulnTimer = 5;
    __coop.chest.resetGameTime(10);
  });
  await p.waitForFunction((k) => !!localStorage.getItem(k), key);
  assert.notEqual(await read(p), payload);
  await pause(p);
  const other = await open('Same profile', { context });
  await play(other).click();
  await action(other, 'Resume run').click();
  await other.waitForFunction(() => uiState.gameTime > 10.4);
  await p.waitForFunction(() => uiState.gameState === 'MENU');
  await other.evaluate(() => {
    const pilot = world.with('isLocalPlayer').first;
    pilot.invulnTimer = 0;
    __coop.combat.hitPlayer(pilot, 1000, 1, 0, 0, 0, 'shot');
  });
  await other
    .locator('.defeat-tip')
    .filter({ hasText: /enemy fire/i })
    .waitFor();
  assert.equal(await read(other), null);
  await other.locator('.run-report .loadout-toggle').click();
  await other
    .locator('.run-report .build')
    .filter({ hasText: /pulse repeater/i })
    .waitFor();
  await p.waitForFunction(() => !/continue/i.test(document.querySelector('.play-cta')?.innerText));
  await other.close();
  await p.reload();
  await p.getByRole('button', { name: 'Records', exact: true }).tap();
  await p.getByRole('tab', { name: 'Stats', exact: true }).tap();
  assert.equal(await p.locator('.history-list .loadout-toggle').count(), 1);
  await p.locator('.history-list .loadout-toggle').first().tap();
  await p
    .locator('.history-list .build')
    .filter({ hasText: /enemy fire/i })
    .waitFor();
  console.log(
    '✓ Autosave moved between tabs without duplicate settlement. Defeat and gear remained in Records after reload',
  );

  const limited = await open('No quota', {
    initialise: () => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'geofighters_solo_v1')
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        original.call(this, key, value);
      };
    },
  });
  await play(limited).click();
  await limited.locator('.onb-skip').click();
  await limited.locator('.proto-card').first().click();
  await limited.waitForFunction(() => uiState.gameTime > 0.3);
  await pause(limited);
  await action(limited, 'Save and quit').click();
  await limited.getByText(/still paused/i).waitFor();
  assert.equal(await read(limited), null);
  await limited.getByRole('button', { name: /resume/i }).click();
  await limited.waitForFunction(() => uiState.gameTime > 1);
  console.log('✓ A failed save kept the run playable');
});
