/** A pilot can close the page as soon as a card lands, before the game loop
 * has a chance to send that decision. Exercise both sides of a host change. */
import assert from 'node:assert/strict';
import { startParty, withGame } from './harness.mjs';

async function exercise({ open, game }, httpOnly) {
  const host = await open('First', { relay: httpOnly });
  await host.getByRole('button', { name: /play with friends/i }).click();
  await host.getByRole('button', { name: /host a lobby/i }).click();
  const room = await host.locator('.lobby-code').innerText();
  const guest = await open('Second', { room, relay: httpOnly });
  await startParty(host, [guest]);
  const ready = () =>
    !!window.uiState &&
    uiState.gameState === 'PLAYING' &&
    !uiState.networkRecovery &&
    !uiState.showProtocolChoice &&
    uiState.networkStatus === 'connected' &&
    __coop.net.netDebug.applied >= 5;
  const gear = (id) => {
    const p =
      id === uiState.peerId ? world.with('isLocalPlayer').first : __coop.net.remotePlayers.get(id);
    return {
      weapons: p.weaponSlots,
      passives: p.passiveSlots,
      spent: p.spentUpgrades ?? 0,
      level: p.level,
    };
  };
  const otherId = await guest.evaluate(() => uiState.peerId);
  const party = game.party.rooms.get(room);
  for (const target of [guest, host]) {
    const role = target === host ? 'host' : 'guest';
    const other = target === host ? guest : host;
    const id = await target.evaluate(() => uiState.peerId);
    const authority = await host.evaluate((id) => {
      for (const p of world.with('isPlayer')) {
        p.xpMax = 1e6;
        p.invulnTimer = 100;
        if (p.connectionId !== id) continue;
        p.level++;
        if (p.isLocalPlayer) __coop.upgrade.triggerLevelUp();
      }
      return uiState.peerId;
    }, id);
    await target.locator('.card.choice-card').first().waitFor();
    // Ensure the other pilot already knows about the earned, unspent level.
    await guest.waitForFunction((id) => {
      const p =
        id === uiState.peerId
          ? world.with('isLocalPlayer').first
          : __coop.net.remotePlayers.get(id);
      return p?.level === 2 && p?.xpMax === 1e6;
    }, id);
    await guest.waitForFunction(
      (http) =>
        __coop.net.netDebug.applied >= 50 &&
        (http
          ? uiState.netTransport === 'relay' &&
            __coop.net.getSocket().io.engine.transport.name === 'polling'
          : uiState.netTransport === 'p2p'),
      httpOnly,
    );
    assert.ok(party.players.get(otherId).synced, 'Guest must have a full snapshot before reload');
    const before = await other.evaluate(gear, id);
    assert.equal(before.level, 2);
    assert.equal(before.spent, 0);
    const navigation = target.waitForEvent('framenavigated', (f) => f === target.mainFrame());
    const picked = await target.evaluate(() => {
      const card = uiState.upgradeChoices.find((c) => c.type !== 'health');
      if (!card) throw new Error('No equipment offered');
      __coop.upgrade.selectUpgrade(card);
      const p = world.with('isLocalPlayer').first;
      const value = JSON.parse(
        JSON.stringify({
          weapons: p.weaponSlots,
          passives: p.passiveSlots,
          spent: p.spentUpgrades,
          level: p.level,
        }),
      );
      location.reload();
      return value;
    });
    assert.equal(picked.spent, 1);
    await navigation;
    await target.waitForFunction(ready);
    assert.equal(await target.evaluate(() => uiState.peerId), id);
    assert.deepEqual(await target.evaluate(gear, id), picked, role + ' lost the last choice');
    assert.equal(await target.evaluate(() => uiState.showUpgrade), false, 'Reopened a spent level');
    assert.equal(
      await target.evaluate(() => 'pick' in JSON.parse(sessionStorage.getItem('geo_party_v2'))),
      false,
    );
    await other.waitForFunction(
      (id) => uiState.isHost && __coop.net.remotePlayers.get(id)?.spentUpgrades === 1,
      id,
    );
    assert.deepEqual(await other.evaluate(gear, id), picked, role + ' and authority disagree');
    assert.equal(await other.evaluate(() => uiState.peerId), target === host ? otherId : authority);
    assert.equal(party.hostId, target === host ? otherId : authority);
    console.log(
      '✓',
      httpOnly ? 'Polling' : 'Direct',
      role,
      'kept the exact selection after an immediate reload',
    );
  }
  // The second pilot now hosts. Simulate the same pilot and character in a
  // later game with one unspent level and an otherwise affordable old choice.
  const id = await host.evaluate(() => uiState.peerId);
  await guest.evaluate((id) => {
    const player = __coop.net.remotePlayers.get(id);
    player.level++;
    player.invulnTimer = 60;
  }, id);
  await host.locator('.card.choice-card').first().waitFor();
  const before = await host.evaluate(gear, id);
  assert.equal(before.level, 3);
  await host.evaluate(() => {
    window.addEventListener(
      'pagehide',
      () => {
        const ticket = JSON.parse(sessionStorage.getItem('geo_party_v2'));
        ticket.pick.build.weapons[0].level++;
        ticket.pick.build.spent++;
        ticket.pick.epoch -= 2;
        sessionStorage.setItem('geo_party_v2', JSON.stringify(ticket));
        sessionStorage.setItem('test-old-pick', 'saved');
      },
      { once: true },
    );
  });
  await host.reload();
  await host.waitForFunction(ready);
  assert.equal(await host.evaluate(() => sessionStorage.getItem('test-old-pick')), 'saved');
  await host.locator('.card.choice-card').first().waitFor();
  assert.deepEqual(await host.evaluate(gear, id), before);
  assert.deepEqual(await guest.evaluate(gear, id), before);
  console.log('✓ An earlier run could not use the new pilot’s unspent choice');
}
for (const httpOnly of [false, true])
  await withGame((ctx) => exercise(ctx, httpOnly), { httpOnly });
