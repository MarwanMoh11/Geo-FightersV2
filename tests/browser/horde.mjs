/** Four real renderers + one party server. The QA setup places an authored
 * wave at boss time, then exercises the normal codec, simulation and handoff. */
import assert from 'node:assert/strict';
import { withGame, startParty } from './harness.mjs';
import { conditionRtc, conditionRelay } from './netConditions.mjs';

function setupHorde() {
  const { factories: f, chest, timeline } = __coop;
  const scene = world.with('isLocalPlayer').first.transform.parent;
  for (const p of world.with('isPlayer')) {
    p.invulnTimer = 45;
    p.xpMax = 800000;
  }
  const start = 480.02;
  timeline.resumeTimeline(start);
  chest.resetGameTime(start);
  const kinds = ['virus', 'glitch', 'spitter', 'firewall', 'stalker'];
  for (let i = 0; i < 2350; i++) {
    const theta = i * 2.39996,
      rad = 15 + (21 * (i % 41)) / 41;
    f.spawnEnemy(
      scene,
      rad * Math.cos(theta),
      rad * Math.sin(theta),
      kinds[i % kinds.length],
      4,
      0.12,
      false,
      1.6,
    );
  }
  for (let i = 0; i < 410; i++) {
    const theta = i * 2.4;
    f.spawnXP(scene, Math.cos(theta) * 24, Math.sin(theta) * 24, 1);
  }
  for (let i = 0; i < 48; i++) {
    const theta = (i * Math.PI) / 24;
    f.spawnEnemyProjectile(
      scene,
      Math.cos(theta) * 11,
      Math.sin(theta) * 11,
      -Math.cos(theta) * 2,
      -Math.sin(theta) * 2,
      7,
      0xff44aa,
    );
  }
}
function beginMeasure() {
  const samples = (window.measurements = {
    frames: [],
    start: performance.now(),
    net: [],
    bytes: __coop.net.netDebug.trafficBytes,
    plain: __coop.net.netDebug.plainBytes,
    dual: __coop.net.netDebug.dualFrames,
  });
  let prev = performance.now(),
    seen = 0,
    last = 0;
  const record = (now) => {
    if (window.measurements !== samples) return;
    const { applied } = __coop.net.netDebug;
    if (applied !== seen) {
      if (last) samples.net.push(now - last);
      seen = applied;
      last = now;
    }
    samples.frames.push(now - prev);
    prev = now;
    requestAnimationFrame(record);
  };
  requestAnimationFrame(record);
}
function read() {
  const samples = window.measurements;
  window.measurements = null;
  const ids = new Set();
  for (const e of world.with('position')) {
    if (
      ids.has(e.id) ||
      world.get(e.id) !== e ||
      !Number.isFinite(e.position.x + e.position.y + e.position.z)
    )
      throw Error('Corrupt entity ' + e.id);
    ids.add(e.id);
  }
  const {
    applied,
    sent,
    lastSentBytes,
    invalid,
    stale,
    packedSent,
    packedReceived,
    deltaReceived,
    deltaSent,
    missingBase,
    trafficBytes,
    plainBytes,
  } = __coop.net.netDebug;
  const p95 = (items) =>
    Math.round(items.sort((a, b) => a - b)[Math.floor(0.95 * items.length)] ?? 0);
  return {
    pilot: uiState.playerName,
    transport: uiState.netTransport,
    frames: Math.round((samples.frames.length * 1000) / (performance.now() - samples.start)),
    frame95: p95(samples.frames),
    gap95: p95(samples.net),
    backups: __coop.net.netDebug.dualFrames - samples.dual,
    enemies: world.count('isEnemy'),
    boss: world.count('isBoss'),
    applied,
    sent,
    lastSentBytes,
    invalid,
    stale,
    deltas: deltaReceived + deltaSent,
    packed: packedReceived + packedSent,
    missingBase,
    uploadMbps: +(
      (8 * (trafficBytes - samples.bytes)) /
      (performance.now() - samples.start) /
      1000
    ).toFixed(2),
    savings:
      plainBytes > samples.plain
        ? Math.round(100 * (1 - (trafficBytes - samples.bytes) / (plainBytes - samples.plain)))
        : 0,
  };
}

await withGame(async ({ open, shot, game }) => {
  const impaired = process.env.GEO_HORDE_LOSS === '1';
  const relayStats = impaired ? conditionRelay(game.io) : null;
  const config = {
    initialise: conditionRtc,
    quality: process.env.GEO_TEST_QUALITY ?? 'medium',
    viewport: { width: 1024, height: 640 },
  };
  const host = await open('Leader', config);
  await host.getByRole('button', { name: /play with friends/i }).click();
  await host.getByRole('button', { name: /host a lobby/i }).click();
  const room = await host.locator('.lobby-code').innerText();
  const guest = await open('Scout', { ...config, room });
  const relay = await open('Relay', { ...config, room, relay: true });
  const mobile = await open('Touch', {
    ...config,
    room,
    touch: true,
    viewport: { width: 844, height: 390 },
  });
  const guests = [guest, relay, mobile];
  await startParty(host, guests);
  const pages = [host, ...guests];
  await host.waitForFunction(
    () => uiState.netTransport === 'mixed' && __coop.net.netDebug.sent > 32,
  );
  if (impaired)
    await Promise.all(
      pages.map((p) =>
        p.evaluate(() => {
          window.__link.mode = 'direct';
        }),
      ),
    );
  await host.evaluate(setupHorde);
  await Promise.all(
    pages.map((p) =>
      p.waitForFunction(
        () =>
          uiState.gameTime > 480 &&
          world.count('isBoss') === 1 &&
          world.count('isEnemy') >= 2200 &&
          world.count('isXP') > 300,
      ),
    ),
  );
  await Promise.all(pages.map((p) => p.evaluate(beginMeasure)));
  await host.waitForFunction(() => uiState.gameTime > 488);
  const reports = await Promise.all(pages.map((p) => p.evaluate(read)));
  console.table(reports);
  const native = await host.evaluate(() => window.__link);
  assert.ok(native.whole > 10, 'Expected the negotiated channel to carry a whole horde update');
  assert.ok(reports[0].lastSentBytes > 14000);
  assert.ok(
    reports.every((r) => r.packed > 10),
    'Payload compression failed to negotiate',
  );
  assert.ok(
    reports[0].savings > 18 && reports.every((r) => r.deltas > 10 && r.missingBase === 0),
    'Delta compression did not engage cleanly',
  );
  if (impaired) {
    const stats = await Promise.all(pages.map((p) => p.evaluate(() => window.__link)));
    console.log('Injected loss', stats, relayStats);
    assert.ok(
      stats[0].dropped > 0 && stats[0].delayed > 0 && relayStats['host-update']?.dropped > 0,
    );
    assert.ok(
      reports.slice(1).every((r) => r.gap95 < 450),
      'Too many long pauses on the impaired link',
    );
  }
  assert.ok(reports.every((r) => r.enemies >= 2000 && r.boss === 1 && !r.invalid));
  assert.ok(reports.slice(1).every((r) => r.applied > 40 && r.gap95 > 0));
  assert.ok(
    reports.some((r) => r.transport === 'relay') && reports.some((r) => r.transport === 'p2p'),
  );
  await shot(relay, 'horde-relay');
  await shot(mobile, 'horde-touch');
  // Retain the live peer connections. A previous run's fragment sequence
  // must not make the first large updates in the rematch look stale.
  await host.evaluate(() => {
    world.with('isBoss').first.health.current = 0;
  });
  await Promise.all(
    pages.map((p) =>
      p.waitForFunction(() => uiState.gameState === 'GAME_OVER' && uiState.isVictory),
    ),
  );
  await host.getByRole('button', { name: /return to lobby/i }).click();
  await Promise.all(pages.map((p) => p.locator('.lobby-code').waitFor()));
  await host.evaluate(() => {
    window.__link.smallChannel = true;
  });
  await startParty(host, guests);
  await host.evaluate(setupHorde);
  await Promise.all(
    guests.map((p) =>
      p.waitForFunction(
        () =>
          uiState.gameTime > 481.25 && world.count('isBoss') === 1 && world.count('isEnemy') > 2000,
        null,
        { timeout: 5500 },
      ),
    ),
  );
  const small = await host.evaluate(() => window.__link);
  assert.ok(small.fragmented > native.fragmented + 10);
  console.log(
    '✓ Large messages accepted on modern channels and fragmented on a simulated 16 KiB channel during rematch',
  );
  const t = await host.evaluate(() => uiState.gameTime);
  await host.close();
  await Promise.all(
    guests.map((p) =>
      p.waitForFunction(
        (t) =>
          !uiState.networkRecovery &&
          uiState.gameTime > t + 1 &&
          uiState.lobby.players.some((s) => s.isHost && s.name !== 'Leader'),
        t,
      ),
    ),
  );
  const after = await Promise.all(
    guests.map((p) =>
      p.evaluate(() => ({
        host: uiState.isHost,
        horde: world.count('isEnemy'),
        boss: world.count('isBoss'),
        invalid: __coop.net.netDebug.invalid,
        time: uiState.gameTime,
      })),
    ),
  );
  console.log('Post-handoff', after);
  assert.equal(after.filter((p) => p.host).length, 1);
  assert.ok(after.every((p) => p.boss === 1 && p.horde >= 2000 && !p.invalid));
  const owner = guests[after.findIndex((p) => p.host)];
  await owner.evaluate(() => {
    world.with('isBoss').first.health.current = 0;
  });
  await Promise.all(
    guests.map((p) =>
      p.waitForFunction(() => uiState.gameState === 'GAME_OVER' && uiState.isVictory),
    ),
  );
  console.log(
    '✓ A fragmented boss wave survived loss of the host, stayed playable and delivered one victory to every remaining seat',
  );
});
