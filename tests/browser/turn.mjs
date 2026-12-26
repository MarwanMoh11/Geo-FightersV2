/** Optional integration against a test TURN service. Both Chromium peers
 * must allocate relays using credentials from the local party server. */
import assert from 'node:assert/strict';
import { withGame } from './harness.mjs';

if (!process.env.TURN_URLS || !process.env.TURN_SECRET)
  throw Error('Set TURN_URLS and TURN_SECRET for an isolated test relay before running test:turn');

function relayOnly() {
  const Peer = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends Peer {
    constructor(options) {
      // The app still fetches /ice, constructs its own offer and exchanges
      // candidates. Exclude other routes so a direct LAN link cannot pass.
      const iceServers = options.iceServers.filter((entry) =>
        entry.urls.some((url) => /^turns?:/.test(url)),
      );
      super({ ...options, iceServers, iceTransportPolicy: 'relay' });
      window.testPeer = this;
    }
  };
  localStorage.setItem(
    'geofighters_settings',
    JSON.stringify({
      qualityLevel: 'medium',
      scoreSharing: 'off',
      upgradeAssist: 'all',
    }),
  );
}

async function selectedPair() {
  const peer = window.testPeer;
  if (!peer || peer.connectionState !== 'connected') return;
  const stats = await peer.getStats();
  for (const row of stats.values()) {
    if (row.type !== 'transport' || !row.selectedCandidatePairId) continue;
    const pair = stats.get(row.selectedCandidatePairId);
    return {
      local: stats.get(pair.localCandidateId)?.candidateType,
      remote: stats.get(pair.remoteCandidateId)?.candidateType,
      sent: pair.bytesSent,
      received: pair.bytesReceived,
    };
  }
}

await withGame(
  async ({ open, shot }) => {
    const config = { debug: false, initialise: relayOnly };
    const host = await open('Lead', config);
    await host.getByRole('button', { name: /play with friends/i }).click();
    await host.getByRole('button', { name: /host a lobby/i }).click();
    const room = await host.locator('.lobby-code').innerText();
    const guest = await open('Wing', { ...config, room });
    await guest.getByRole('button', { name: /ready up/i }).click();
    await host.getByRole('button', { name: /start run/i }).click();
    const pages = [host, guest];
    await Promise.all(
      pages.map(async (p) => {
        await p.locator('.proto-card').first().click();
        await p.locator('.net-chip').filter({ hasText: /turn/i }).waitFor();
        await p.locator('.anchor.mate:not([hidden]) .tag').waitFor();
      }),
    );
    const before = await Promise.all(pages.map((p) => p.evaluate(selectedPair)));
    for (const pair of before) {
      assert.equal(pair?.local, 'relay');
      assert.equal(pair?.remote, 'relay');
    }
    const x = await host.locator('.anchor.mate').evaluate((el) => el.getBoundingClientRect().x);
    await guest.keyboard.down('ArrowRight');
    try {
      await host.waitForFunction(
        (start) => document.querySelector('.anchor.mate')?.getBoundingClientRect().x > start + 35,
        x,
      );
    } finally {
      await guest.keyboard.up('ArrowRight');
    }
    await guest.keyboard.press('g');
    await host.getByLabel('Wing marked a position').waitFor();
    await shot(host, 'turn-party');
    const after = await Promise.all(pages.map((p) => p.evaluate(selectedPair)));
    for (const [i, pair] of after.entries()) {
      assert.ok(pair.sent > before[i].sent && pair.received > before[i].received);
      assert.equal(pair.local, 'relay');
      assert.equal(pair.remote, 'relay');
    }
    console.log(
      '✓ Both peers allocated TURN relays, exchanged combat data, moved and pinged',
      after,
    );
  },
  { release: true },
);
