/**
 * node tests/browser/conditions.mjs [--one-way|--inputs] [--data-only] [--matrix] [--profile]
 * Block both directions by default. --one-way drops just the host's channel,
 * leaving guest input flowing until the receiver detects stale snapshots.
 * --inputs drops just guest input. --data-only lets the probes through.
 * --matrix exercises loss on each leg as well as a complete blackout.
 * --profile samples 24 movements in each direction on each sustained link.
 * --polling checks a full HTTP-only relay with a 35 ms delay each way.
 */
import assert from 'node:assert/strict';
import { withGame, startParty } from './harness.mjs';
import {
  conditionRtc,
  conditionRelay,
  conditionPolling,
  attachProbe,
  readTrace,
  metrics,
} from './netConditions.mjs';

const matrix = process.argv.includes('--matrix');
const polling = process.argv.includes('--polling');
const profile = process.argv.includes('--profile') || polling;
assert.ok(!matrix || !profile, 'Run long movement profiles separately from the fault matrix');
const scenarios = matrix
  ? ['both', 'host', 'guest'].flatMap((side) =>
      [false, true].map((dataOnly) => ({ side, dataOnly })),
    )
  : [
      {
        side: process.argv.includes('--inputs')
          ? 'guest'
          : process.argv.includes('--one-way')
            ? 'host'
            : 'both',
        dataOnly: process.argv.includes('--data-only'),
      },
    ];
function largestGap(rows, start) {
  const ticks = rows.slice(start - 1);
  assert.ok(ticks.length >= 2, 'No traffic during handoff');
  return Math.max(...ticks.slice(1).map((r, i) => r.at - ticks[i].at));
}
async function measure({ open, game }) {
  const relay = polling ? conditionPolling(game.io) : conditionRelay(game.io);
  const settings = {
    initialise: conditionRtc,
    relay: polling,
    quality: 'low',
    viewport: { width: 900, height: 560 },
  };
  const host = await open('Latency host', settings);
  await host.getByRole('button', { name: /play with friends/i }).click();
  await host.getByRole('button', { name: /host a lobby/i }).click();
  const room = await host.locator('.lobby-code').innerText();
  const guest = await open('Latency guest', { ...settings, room });
  const pages = [host, guest];
  const both = (fn) => Promise.all(pages.map(fn));
  await startParty(host, [guest]);
  // Isolate movement from collision impulses and modal choices. The players,
  // horde, native keyboard controls and all network paths continue to run.
  await host.evaluate(() => {
    for (const p of world.with('isPlayer')) {
      p.invulnTimer = 180;
      p.xpMax = 1_000_000;
    }
  });
  await both((p) =>
    p.waitForFunction(
      (route) => uiState.netTransport === route && !uiState.networkRecovery,
      polling ? 'relay' : 'p2p',
    ),
  );
  await guest.waitForFunction(() => __coop.net.netDebug.applied >= 6);
  // A slow window can reach its first upgrade before both protocol cards
  // close. Resolve any already queued choices using the game's own controls.
  await both(async (page) => {
    for (let attempts = 0; attempts < 8; attempts++) {
      if (!(await page.evaluate(() => uiState.showUpgrade))) return;
      await page.locator('.choice-card').first().click();
    }
    throw new Error('The opening upgrade dialogs did not clear');
  });
  const seats = await both((p) => p.evaluate(() => uiState.peerId));
  await both((p) => p.evaluate(attachProbe));

  async function mode(value) {
    await both((p) =>
      p.evaluate((mode) => {
        __link.mode = mode;
      }, value),
    );
  }
  async function drive(sign) {
    const keys = sign > 0 ? ['ArrowRight', 'ArrowLeft'] : ['ArrowLeft', 'ArrowRight'];
    await both((p, i) => p.keyboard.down(keys[i]));
    try {
      await both((p) =>
        p.waitForFunction(() => {
          const e = __trace.keys.at(-1);
          const x = world.with('isLocalPlayer').first.position.x;
          return (
            e?.down &&
            performance.timeOrigin + performance.now() - e.at >= 510 &&
            (x - e.x) * e.sign >= 1.3
          );
        }),
      );
    } finally {
      await both((p, i) => p.keyboard.up(keys[i]));
    }
    const final = await both((p) => p.evaluate(() => __trace.keys.at(-1).x));
    await both((p, i) =>
      p.waitForFunction(
        (x) => {
          const p = __coop.net.remotePlayers.values().next().value;
          const e = __trace.keys.at(-1);
          return (
            !e.down &&
            performance.timeOrigin + performance.now() - e.at >= 400 &&
            Math.abs(p.position.x - x) < 0.04 &&
            Math.abs(p.velocity.x) < 0.01
          );
        },
        final[1 - i],
      ),
    );
  }
  async function exercise(name, path, repeats) {
    const first = await both((p) => p.evaluate(readTrace));
    await both((p) =>
      p.evaluate(() => {
        __trace.inputs.length =
          __trace.poses.length =
          __trace.updates.length =
          __trace.keys.length =
            0;
      }),
    );
    for (let i = 0; i < repeats; i++) {
      // Vary the phase of a keypress against the display and network ticks.
      // Repeating a fixed frame count can bias every sample toward one edge.
      if (profile) await new Promise((resolve) => setTimeout(resolve, (i * 13) % 37));
      await drive(i % 2 ? -1 : 1);
    }
    const [h, g] = await both((p) => p.evaluate(readTrace));
    const data = metrics(h, g);
    const backups = [h, g].map((current, i) => current.dualFrames - first[i].dualFrames);
    const late = g.stale - first[1].stale;
    console.log(name, JSON.stringify({ ...data, late, backups }));
    if (name === 'clean direct') {
      // The steady route should not depend on the relay. Allow one short
      // gap on a busy test machine without accepting continuous duplication.
      assert.ok(Math.max(...backups) <= Math.max(6, data.samples * 0.05));
    }
    assert.deepEqual([h.peer, g.peer], seats);
    assert.equal(h.room, room);
    assert.equal(g.room, room);
    assert.equal(h.transport, path);
    assert.equal(g.transport, path);
    assert.equal(h.invalid + g.invalid, 0);
    assert.equal(data.regressed + data.inputRegressions, 0, 'Applied an obsolete update');
    assert.ok(data.samples >= 12, 'Too few matched gameplay snapshots');
    assert.ok(data.ageP95Ms < 500 && data.gapP95Ms < 600, 'Stale gameplay during an active link');
    for (const direction of [data.input, data.snapshots]) {
      assert.equal(direction.entries, repeats);
      assert.ok(direction.maxOwnMs < 350, 'Local movement stalled');
      assert.ok(
        direction.maxMirrorMs < 700 && direction.settledMs < 750,
        'Remote movement stalled',
      );
      assert.ok(
        direction.movingErrorP95 < 2.5 && direction.finalError <= 0.1,
        'Excessive position divergence',
      );
    }
    if (path === 'p2p') assert.ok(h.peerFrames > first[0].peerFrames + 10);
    else assert.ok(h.relayFrames > first[0].relayFrames + 10);
    if (name === 'impaired direct') {
      console.log('RTC packets', h.link, g.link);
      assert.ok(
        h.link.dropped > 0 && g.link.dropped > 0 && late > 0,
        'Loss/reorder profile was bypassed',
      );
      assert.ok(data.ageMs >= 26, 'The RTC delay did not reach the guest');
    }
    if (path === 'relay') assert.ok(data.ageMs >= 40, 'The relay delay did not reach the guest');
  }
  if (polling) {
    await exercise('HTTP polling', 'relay', 24);
    assert.deepEqual(
      Object.values(game.io.engine.clients).map((c) => c.transport.name),
      ['polling', 'polling'],
    );
    console.log('HTTP transport', relay);
    assert.ok(relay.requests > 100 && relay.inline > 100);
    assert.equal(relay.attachments, 0, 'A snapshot incurred an extra polling request');
    return;
  }
  await exercise('clean direct', 'p2p', profile ? 24 : 2);
  await mode('direct');
  await exercise('impaired direct', 'p2p', profile ? 24 : 4);

  for (const { side, dataOnly } of scenarios) {
    const before = await both((p) => p.evaluate(readTrace));
    const fault = dataOnly ? 'data-only' : 'blackout';
    if (side !== 'both')
      await (side === 'host' ? host : guest).evaluate((fault) => {
        __link.mode = fault;
      }, fault);
    else await mode(fault);
    await both((p) => p.waitForFunction(() => uiState.netTransport === 'relay'));
    await host.waitForFunction(
      (n) => __coop.net.netDebug.relayFrames >= n + 5,
      before[0].relayFrames,
    );
    await guest.waitForFunction((n) => __coop.net.netDebug.applied >= n + 5, before[1].applied);
    await host.waitForFunction((n) => __trace.inputs.length >= n + 5, before[0].inputs.length);
    const [sender, fallback] = await both((p) => p.evaluate(readTrace));
    // A message already in the receive queue can land as the link goes dark.
    // Measure the outage between the last accepted frame and the next one.
    const snapshots = largestGap(fallback.updates, before[1].updates.length);
    const inputs = largestGap(sender.inputs, before[0].inputs.length);
    for (const [index, current] of [sender, fallback].entries()) {
      const interrupted = side === 'both' || side === (index === 0 ? 'host' : 'guest');
      assert.equal(
        current.link.blocked > before[index].link.blocked,
        interrupted,
        'Unexpected interruption direction',
      );
      if (dataOnly && interrupted)
        assert.ok(
          current.link.control > before[index].link.control,
          'No control probes during interruption',
        );
    }
    console.log(
      'Interruption',
      side,
      fault,
      'snapshot gap (ms)',
      Math.round(snapshots),
      'input gap (ms)',
      Math.round(inputs),
    );
    assert.ok(Math.max(snapshots, inputs) < 700, 'Automatic fallback took too long');
    await exercise('impaired relay', 'relay', profile ? 24 : matrix ? 2 : 4);
    console.log('Relay volatile updates', relay);
    assert.ok(relay['host-update'].dropped > 0 && relay['client-update'].dropped > 0);

    const baseline = await host.evaluate(() => __coop.net.netDebug.peerFrames);
    const start = performance.now();
    await mode('clean');
    await both((p) => p.waitForFunction(() => uiState.netTransport === 'p2p'));
    await host.waitForFunction((n) => __coop.net.netDebug.peerFrames >= n + 5, baseline);
    const recovery = Math.round(performance.now() - start);
    console.log('Re-established direct path plus five frames (ms)', recovery);
    assert.ok(recovery < 2000, 'Automatic recovery took too long');
    await exercise('recovered direct', 'p2p', 2);
  }
}
await withGame(measure, { httpOnly: polling });
