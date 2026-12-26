/** Multiplayer interaction regressions. QA hooks set up rare combinations
 * (two pilots on one door, damage during an upgrade, reloading mid-draft).
 * Actions and result delivery run through normal input and network code. */
import assert from 'node:assert/strict';
import { withGame, startParty } from './harness.mjs';

await withGame(async ({ open, shot }) => {
  const host = await open('Leader');
  await host.getByRole('button', { name: /play with friends/i }).click();
  await host.getByRole('button', { name: /host a lobby/i }).click();
  const room = await host.locator('.lobby-code').innerText();
  const guest = await open('Wing', { room, touch: true, viewport: { width: 844, height: 390 } });
  await startParty(host, [guest]);
  const id = await guest.evaluate(() => uiState.peerId);
  const both = (fn) => Promise.all([host, guest].map(fn));
  async function place(x, z, all = false) {
    const coordinates = { id, x, z, all };
    const move = ({ id, x, z, all }) => {
      for (const p of world.with('isPlayer')) {
        if (!all && id !== p.connectionId) continue;
        p.position.set(x, 0.5, z);
        p.transform?.position.copy(p.position);
        p.netX = x;
        p.netZ = z;
        p.netGrace = 6;
        p.velocity.set(0, 0, 0);
        p.knockback?.set(0, 0, 0);
      }
    };
    await both((p) => p.evaluate(move, coordinates));
    await host.waitForFunction(({ id, x, z }) => {
      const p = __coop.net.remotePlayers.get(id);
      return Math.hypot(p.position.x - x, p.position.z - z) < 0.5;
    }, coordinates);
  }
  function quietArena() {
    return host.evaluate(() => {
      for (const p of world.with('isPlayer')) {
        p.isInvulnerable = true;
        p.xpMax = 900000;
      }
    });
  }
  await quietArena();
  // A downed pilot must still be able to steer towards a rescuer. Movement
  // starts on the phone, crosses the data channel and is limited by the host.
  await place(-6, 0);
  const beforeDown = await host.evaluate((id) => {
    const p = __coop.net.remotePlayers.get(id);
    const stats = { max: p.health.max, recovery: p.stats.recovery };
    // Isolate the exact revive amount from healing between two network ticks.
    p.stats.recovery = 0;
    p.health.current = 0;
    return stats;
  }, id);
  await guest.waitForFunction(() => uiState.health.current === 0);
  await guest.getByRole('button', { name: 'Ping squad' }).tap();
  await host.waitForFunction((id) => uiState.squadPings.some((p) => p.id === id && p.down), id);
  await guest.waitForFunction(() => !!uiState.rescueTarget);
  const touch = await guest.context().newCDPSession(guest);
  const point = (x) => ({ x, y: 279, id: 6 });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(90)] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(165)] });
  await host.waitForFunction((id) => __coop.net.remotePlayers.get(id).position.x > -0.8, id);
  assert.equal(await guest.evaluate(() => uiState.rescueTarget), null, 'Touch must take over');
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await guest.waitForFunction(() => uiState.party.some((p) => p.isLocal && p.revivePct > 5));
  const drift = await host.evaluate((id) => {
    const p = __coop.net.remotePlayers.get(id);
    return { hp: p.health.current, speed: p.velocity.length(), r: p.reviveProgress };
  }, id);
  assert.ok(
    drift.hp === 0 && drift.speed <= 3.05 && drift.r > 0 && drift.r < 1,
    JSON.stringify(drift),
  );
  await shot(guest, 'drift-revive');
  await guest.waitForFunction(() => uiState.health.current > 0);
  assert.deepEqual(await guest.evaluate(() => [uiState.health.current, uiState.health.max]), [
    Math.round(beforeDown.max / 2),
    beforeDown.max,
  ]);
  await host.evaluate(
    ({ id, recovery }) => {
      __coop.net.remotePlayers.get(id).stats.recovery = recovery;
    },
    { id, recovery: beforeDown.recovery },
  );
  console.log(
    '✓ A downed phone pilot pinged, steered to a living teammate and revived at half health',
  );
  await guest.evaluate(() =>
    __coop.net.sendClientRequest('breach-claim', { nodeId: 'databank', key: true }),
  );
  await guest.waitForFunction(() => uiState.callout === 'MOVE CLOSER TO THE DOOR');
  await place(0, -56.8, true);
  await both((p) => p.locator('.bp-btn.main').waitFor());
  await guest.locator('.bp-btn.main').tap();
  await guest.waitForFunction(() => uiState.breach?.nodeId === 'depot_1');
  await host.waitForFunction((id) => __coop.net.remotePlayers.get(id).isDiving, id);
  await host.keyboard.press('e');
  assert.equal(await host.evaluate(() => !!uiState.breach), false);
  await guest.evaluate(() => __coop.breach.resolveBreach('win'));
  await guest.waitForFunction(() => !!uiState.dive);
  await host.waitForFunction((id) => __coop.net.remotePlayers.get(id).breachPhase === 'dive', id);
  const claim = await host.evaluate(() =>
    __coop.breach.netCollectNodeStates().find((n) => n.id === 'depot_1'),
  );
  assert.equal(claim.by, id);
  await shot(guest, 'dive');
  await host.evaluate((id) => {
    const p = __coop.net.remotePlayers.get(id);
    __coop.loot.awardXP(p, p.xpMax - p.xp);
    p.xpMax = 900000;
  }, id);
  await guest.waitForFunction(() => uiState.level === 2);
  assert.equal(await guest.evaluate(() => uiState.showUpgrade), false);
  await guest.evaluate(() => __dive.exitDive('win'));
  await host.waitForFunction(() => world.count('isPickup') > 0);
  await guest.waitForFunction(() => uiState.showUpgrade && !uiState.dive);
  await guest.locator('[data-choice]').first().tap();
  await host.waitForFunction((id) => __coop.net.remotePlayers.get(id).spentUpgrades === 1, id);
  const receipt = await host.evaluate((id) => {
    const p = __coop.net.remotePlayers.get(id);
    return {
      credits: p.runCredits,
      version: __coop.breach.netCollectNodeStates().find((n) => n.id === 'depot_1').v,
    };
  }, id);
  assert.ok(receipt.credits >= 21);
  await guest.evaluate(
    (version) =>
      __coop.net.sendClientRequest('breach-resolve', {
        nodeId: 'depot_1',
        outcome: 'win',
        version,
      }),
    claim.v,
  );
  await host.waitForFunction(
    () => __coop.breach.netCollectNodeStates().find((n) => n.id === 'depot_1').cd < 44.2,
  );
  const replay = await host.evaluate(() =>
    __coop.breach.netCollectNodeStates().find((n) => n.id === 'depot_1'),
  );
  assert.equal(replay.v, receipt.version);
  assert.equal(replay.by, '');
  assert.equal(replay.op, true);
  console.log(
    '✓ Door proximity and contention, guest dive, shared drops, deferred level and stale win rejection',
  );

  await place(22, -26.6);
  await host.evaluate((id) => {
    const p = __coop.net.remotePlayers.get(id);
    world.add({
      isPickup: true,
      pickupType: 'key',
      position: p.position.clone(),
      velocity: p.velocity.clone(),
    });
  }, id);
  await guest.locator('.bp-btn.key').waitFor();
  await guest.locator('.bp-btn.key').tap();
  await host.waitForFunction((id) => {
    const p = __coop.net.remotePlayers.get(id);
    return p.keysHeld === 0 && p.fireTimer > 25 && uiState.relaySlowTimer > 0;
  }, id);
  await guest.waitForFunction(
    () => uiState.skeletonKeys === 0 && uiState.shrineFireTimer > 25 && uiState.relaySlowTimer > 0,
  );
  assert.equal(await host.evaluate(() => uiState.shrineFireTimer), 0);
  console.log('✓ Guest skeleton key consumed once, personal fire boost and shared slowdown');
  await place(12, -9);
  const ranks = (id) => {
    const p = __coop.net.remotePlayers.get(id);
    return [...p.weaponSlots, ...p.passiveSlots].reduce((sum, slot) => sum + slot.level, 0);
  };
  const beforeChest = await host.evaluate(ranks, id);
  await host.evaluate((id) => {
    const p = __coop.net.remotePlayers.get(id);
    const scene = p.transform.parent;
    __coop.chest.spawnChest(scene, p.position.x, p.position.z, 'rare');
    __coop.chest.spawnChest(scene, p.position.x, p.position.z, 'epic');
  }, id);
  await host.waitForFunction((id) => __coop.net.remotePlayers.get(id).lastChest === 2, id);
  assert.equal(await host.evaluate(ranks, id), beforeChest + 8);
  const notices = await guest.evaluate(() => uiState.cacheFeed.map((r) => [r.rarity, r.index]));
  assert.deepEqual(notices, [
    ...[1, 2, 3].map((i) => ['rare', i]),
    ...[1, 2, 3, 4, 5].map((i) => ['epic', i]),
  ]);
  assert.equal(await host.evaluate(() => uiState.cacheFeed.length), 0);
  assert.equal(await guest.locator('[role=dialog]').count(), 0);
  const receiptHud = guest.locator('.cache-receipt');
  await receiptHud.filter({ hasText: /rare/i }).waitFor();
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(90)] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(165)] });
  await host.waitForFunction((id) => {
    const p = __coop.net.remotePlayers.get(id);
    return p.position.x > 13.5 && !p.isUpgrading;
  }, id);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await shot(guest, 'rare-cache');
  await receiptHud.filter({ hasText: /rare\s+2\/3/i }).waitFor();
  for (const [width, height] of [
    [568, 320],
    [320, 568],
  ]) {
    await guest.setViewportSize({ width, height });
    await guest.waitForFunction((w) => innerWidth === w, width);
    const clear = await receiptHud.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const ping = document.querySelector('.ping-btn').getBoundingClientRect();
      return (
        getComputedStyle(el).pointerEvents === 'none' &&
        r.height <= 40 &&
        r.left >= 0 &&
        r.bottom <= innerHeight &&
        r.right <= ping.left
      );
    });
    assert.ok(clear, 'Cache notice obscures phone controls at ' + width);
    await shot(guest, 'cache-' + width);
  }
  await guest.setViewportSize({ width: 844, height: 390 });
  console.log('✓ Two caches granted eight upgrades while the phone kept steering');
  await host.evaluate((id) => {
    const p = __coop.net.remotePlayers.get(id);
    __coop.loot.awardXP(p, p.xpMax - p.xp);
    p.xpMax = 900000;
  }, id);
  await guest.waitForFunction(() => uiState.showUpgrade);
  assert.equal(await receiptHud.isVisible(), false);
  await guest.reload();
  await guest.waitForFunction(
    (id) => window.uiState?.peerId === id && uiState.showUpgrade && !uiState.networkRecovery,
    id,
  );
  const switchOwned = guest.getByRole('switch', { name: /auto-level owned gear/i });
  await switchOwned.tap();
  assert.equal(await switchOwned.getAttribute('aria-checked'), 'true');
  assert.equal(await host.evaluate((id) => __coop.net.remotePlayers.get(id).spentUpgrades, id), 1);
  await shot(guest, 'quick-guest');
  await guest.locator('[data-choice]').first().tap();
  await host.waitForFunction((id) => __coop.net.remotePlayers.get(id).spentUpgrades === 2, id);
  await guest.waitForFunction(() => !uiState.showUpgrade);
  assert.equal(await guest.evaluate(() => world.with('isLocalPlayer').first.lastChest), 2);
  assert.equal(await guest.evaluate(() => uiState.cacheFeed.length), 0);
  console.log('✓ Reconnect retains unspent level, gear and acknowledged chests');

  await place(0, 0, true);
  await host.evaluate(() => __fireEvent('maglev'));
  await both((p) => p.waitForFunction(() => uiState.hazardWarning.startsWith('Clear the tracks')));
  await shot(guest, 'rail-warning');
  await both((p) => p.waitForFunction(() => !uiState.hazardWarning));
  await host.evaluate(() => __coop.chest.resetGameTime(34.9));
  await both((p) => p.waitForFunction(() => !!uiState.uplink));
  const site = await host.evaluate(() => uiState.uplink);
  await place(site.x, site.z, true);
  await guest.waitForFunction(() => uiState.uplink?.percent >= 15 && uiState.uplink?.count === 2);
  await shot(guest, 'uplink');
  await both((p) => p.waitForFunction(() => uiState.uplinksSecured === 1 && !uiState.uplink));
  await guest.waitForFunction(() => uiState.overloadCharge >= 20);
  console.log('✓ Train warnings and shared capture appear on desktop and landscape phone');

  await guest.keyboard.press('p');
  await host.waitForFunction((id) => __coop.net.remotePlayers.get(id).isUpgrading, id);
  const hit = (id) => {
    const p = __coop.net.remotePlayers.get(id);
    p.isInvulnerable = false;
    p.invulnTimer = 0;
    const hit = __coop.combat.hitPlayer(p, 4, 0.1, 0, 0, 0);
    p.isInvulnerable = true;
    return { hit, hp: p.health.current };
  };
  await host.evaluate((id) => {
    // The two caches can roll both armor and regeneration. Keep the same
    // health baseline while the shield drains, even with a healing protocol
    // or a random repair field on the captured uplink.
    const pilot = __coop.net.remotePlayers.get(id);
    pilot.menuShield = 1.5;
    pilot.health.current = pilot.health.max;
    pilot.stats.recovery = 0;
    for (const field of [...world.with('isAnomaly')])
      if (field.anomalyType === 'defrag') world.remove(field);
  }, id);
  const safe = await host.evaluate(hit, id);
  assert.equal(safe.hit, false);
  const guard = guest.locator('.pause-dialog .guard');
  await guard.filter({ hasText: /Shield [12]s/ }).waitFor();
  await guest.waitForTimeout(320);
  await shot(guest, 'shield');
  await guest.waitForFunction((hp) => uiState.health.current === hp, safe.hp);
  await guard.filter({ hasText: 'Exposed' }).waitFor();
  await host.waitForFunction((id) => __coop.net.remotePlayers.get(id).menuShield === 0, id);
  const exposed = await host.evaluate(hit, id);
  assert.ok(exposed.hit && exposed.hp < safe.hp);
  await guest.waitForFunction((hp) => uiState.health.current === hp, exposed.hp);
  await guest.getByRole('button', { name: /back to run/i }).tap();
  await host.waitForFunction((id) => {
    const p = __coop.net.remotePlayers.get(id);
    return !p.isUpgrading && p.menuShield > 0;
  }, id);
  console.log(
    '✓ A guest sees the shield expire, takes damage in the menu and recharges after resuming',
  );
  await both((p) => p.close());
  await handoffRescue(open, shot);
});

async function handoffRescue(open, shot) {
  const leader = await open('Lead', { unlocks: ['ach_win_arena'] });
  await leader.getByRole('button', { name: /choose arena/i }).click();
  await leader.getByRole('button', { name: 'Data Core', exact: true }).click();
  await leader.getByRole('button', { name: /play with friends/i }).click();
  await leader.getByRole('button', { name: /host a lobby/i }).click();
  const room = await leader.locator('.lobby-code').innerText();
  const rescuer = await open('Medic', { room });
  const pilot = await open('Wing', {
    room,
    relay: true,
    touch: true,
    viewport: { width: 320, height: 568 },
  });
  await startParty(leader, [rescuer, pilot]);
  const id = await pilot.evaluate(() => uiState.peerId);
  const ally = await rescuer.evaluate(() => uiState.peerId);
  // Opposite faces of a six-unit Core pillar, outside revive range.
  await Promise.all(
    [leader, rescuer, pilot].map((page) =>
      page.evaluate(
        ({ id, ally }) => {
          for (const p of world.with('isPlayer')) {
            const x = p.connectionId === id ? 6 : p.connectionId === ally ? 18 : -18;
            p.position.set(x, 0.5, -11);
            p.transform?.position.copy(p.position);
            p.netX = x;
            p.netZ = -11;
            p.netGrace = 40;
            p.velocity.set(0, 0, 0);
          }
        },
        { id, ally },
      ),
    ),
  );
  await leader.waitForFunction(
    ({ id, ally }) =>
      Math.abs(__coop.net.remotePlayers.get(id).position.x - 6) < 0.1 &&
      Math.abs(__coop.net.remotePlayers.get(ally).position.x - 18) < 0.1,
    { id, ally },
  );
  await leader.evaluate((id) => {
    for (const p of world.with('isPlayer')) {
      p.xpMax = 1e6;
      p.invulnTimer = 30;
      if (p.connectionId === id) p.health.current = 0;
    }
  }, id);
  await pilot.waitForFunction(() => uiState.health.current === 0);
  const caption = pilot.locator('.objective');
  await caption.filter({ hasText: 'Tap Ping to follow an ally' }).waitFor();
  assert.equal(
    await pilot.locator('.hp-bar .fill').evaluate((el) => el.getBoundingClientRect().width),
    0,
  );
  await rescuer.waitForFunction(() => uiState.callout === 'Wing IS DOWN');
  assert.notEqual(await pilot.evaluate(() => uiState.callout), 'Wing IS DOWN');
  await shot(pilot, 'manual-drift-320');
  await pilot.getByRole('button', { name: 'Ping squad' }).tap();
  await pilot.waitForFunction((ally) => uiState.rescueTarget === ally, ally);
  await pilot.locator('.vitals .revive').filter({ hasText: 'Following pilot 2' }).waitFor();
  await caption.filter({ hasText: 'Steer to cancel' }).waitFor();
  for (const [width, height] of [
    [320, 568],
    [568, 320],
  ]) {
    await pilot.setViewportSize({ width, height });
    // Let the phone compositor present a clean frame at the new orientation.
    await pilot.evaluate(async () => {
      for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
    });
    const inside = await caption.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return (
        r.left >= 0 &&
        r.top >= 0 &&
        r.right <= innerWidth &&
        r.bottom <= innerHeight &&
        el.scrollWidth <= el.clientWidth + 1
      );
    });
    assert.ok(inside, 'Auto-drift prompt clipped at ' + width);
    await shot(pilot, 'assist-core-' + width);
  }
  await leader.waitForFunction(
    (id) => {
      const p = __coop.net.remotePlayers.get(id);
      return p.position.x > 10 && p.position.x < 14 && Math.abs(p.position.z + 11) > 3.45;
    },
    id,
    { timeout: 10000 },
  );
  console.log('✓ A downed touch pilot followed a teammate around Data Core cover on the relay');
  await rescuer.waitForFunction((id) => __coop.net.remotePlayers.get(id).reviveProgress >= 0.6, id);
  await rescuer.evaluate((id) => {
    const p = __coop.net.remotePlayers.get(id);
    const trace = (window.rescueTrace = { start: p.reviveProgress, minimum: p.reviveProgress });
    function sample() {
      if (p.health.current > 0) {
        trace.finished = true;
        return;
      }
      trace.minimum = Math.min(trace.minimum, p.reviveProgress);
      requestAnimationFrame(sample);
    }
    sample();
  }, id);
  await leader.close();
  await rescuer.waitForFunction(() => uiState.isHost && window.rescueTrace.finished);
  await pilot.waitForFunction(
    () => uiState.health.current > 0 && !uiState.networkRecovery && uiState.rescueTarget === null,
  );
  const trace = await rescuer.evaluate(() => window.rescueTrace);
  assert.ok(trace.start >= 0.6 && trace.start < 1, JSON.stringify(trace));
  assert.equal(trace.minimum, trace.start, 'A host change interrupted the rescue');
  assert.equal(await pilot.evaluate(() => uiState.party.find((p) => p.isLocal).dead), false);
  console.log(
    '✓ A new host finished a rescue already',
    Math.round(trace.start * 100) + '% complete',
  );
}
