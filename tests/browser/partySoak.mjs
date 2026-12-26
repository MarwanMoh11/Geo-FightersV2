/** Two or four independent release pages play from lobby to scoreboard.
 * The only pilot inputs are keys and clicks. DOM and frame timing supply the
 * readings, with no direct game-state access or change to the run clock. */
import assert from 'node:assert/strict';
import { withGame } from './harness.mjs';

const time = (text) => text.split(':').reduce((t, n) => 60 * t + Number(n), 0);
const keys = ['KeyD', 'KeyS', 'KeyA', 'KeyW'];
const preferences = [
  'monowire',
  'needle',
  'orbital',
  'pulse',
  'fire rate',
  'projectile',
  'magnet',
  'rail',
  'cooldown',
  'armor',
  'might',
  'damage',
  'speed',
  'health',
];
const maxSeconds = Number(process.env.GEO_SOAK_LIMIT ?? 930);
const quality = process.env.GEO_TEST_QUALITY ?? 'medium';
const httpOnly = process.env.GEO_SOAK_HTTP === '1';
const relayOnly = httpOnly || process.env.GEO_SOAK_RELAY === '1';
const squad = process.env.GEO_SOAK_SQUAD === '1';
function observe() {
  const samples = (window.frameTimes = []);
  let prev = 0;
  function frame(now) {
    if (prev && samples.length < 5000) samples.push(now - prev);
    prev = now;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
function read() {
  const text = (selector) => document.querySelector(selector)?.textContent?.trim() ?? '';
  const choices = Array.from(document.querySelectorAll('.choice-card:not(.proto-card)'), (e) =>
    e.textContent.trim(),
  );
  // Read the same screen-space teammate pointers a pilot can follow.
  // Downed pilots can request auto-drift. Everyone else tries to rescue.
  const me = document.querySelector('.anchor.local:not([hidden])');
  const mate = document.querySelector('.anchor.mate.down:not([hidden])');
  let rescue = null;
  if (me && mate) {
    const a = me.getBoundingClientRect(),
      b = mate.getBoundingClientRect();
    rescue = { dx: b.x - a.x, dy: b.y - a.y };
  }
  const stats = Array.from(document.querySelectorAll('.run-stats dd'), (e) => e.textContent.trim());
  return {
    clock: text('.hud-top time'),
    rescue,
    hp: text('.hp-val'),
    following: /following|reviving/i.test(text('.vitals .revive')),
    level: text('.vitals .level'),
    stats,
    kills: text('.meta .kills strong'),
    path: text('.net-chip'),
    ready: !!text('.ready-label'),
    panel: text('[role=dialog]').slice(0, 98),
    options: choices,
    chest: !!document.querySelector('.continue-btn:enabled'),
    end: !!document.querySelector('.payout-total'),
  };
}
function readGear() {
  return Array.from(document.querySelectorAll('.loadout .weapon, .loadout .passive'), (item) =>
    item.getAttribute('aria-label'),
  ).sort();
}

/** Each isolated browser starts with an empty wallet and no run records.
 * Check the saved receipt against the public results before leaving the room. */
function settlement() {
  const value = (element) => Number(element.textContent.replace(/\D/g, ''));
  const read = (selector) => value(document.querySelector(selector));
  const records = JSON.parse(localStorage.getItem('geo_recent_runs'));
  const { fighter, arena, mode, level, time, victory, kills, score, weapons, passives } =
    records[0];
  return {
    records: records.length,
    mode,
    arena,
    gear: weapons.length + passives.length,
    entry: { character: fighter, level, time, victory, kills, score },
    seat: Number(document.querySelector('.squad-row.me').dataset.seat),
    kills: read('.squad-row.me .squad-kills'),
    level: read('.squad-row.me .squad-lv'),
    banked: read('.payout-total'),
    earned: Array.from(document.querySelectorAll('.payout dd'), value).reduce((s, n) => s + n, 0),
    wallet: read('.payout .wallet'),
    saved: Number(localStorage.getItem('geo_credits')),
  };
}

async function run(page, seat, shot) {
  const title = ['host', 'guest', 'relay', 'phone'][seat];
  const start = Date.now();
  const metrics = [];
  let last = 0,
    lastShot = -60,
    lastAt = start,
    key,
    lastLine = -30,
    levels = 0,
    abilities = 0,
    rescues = 0,
    wasDown = false,
    requestedAt = -Infinity,
    downAt = 0,
    reloaded = false;
  while (Date.now() - start < maxSeconds * 1000) {
    const row = await page.evaluate(read);
    if (row.end) {
      await page.waitForTimeout(440);
      await shot(page, title + '-result');
      const result = await page.evaluate(() => ({
        stats: Array.from(document.querySelectorAll('.run-stats dd'), (e) => e.textContent.trim()),
        party: Array.from(document.querySelectorAll('.squad-row'), (e) => [
          e.querySelector('.squad-name').title,
          e.querySelector('.squad-kills').textContent.trim(),
          e.querySelector('.squad-lv').textContent.trim(),
        ]),
        reward: document.querySelector('.payout-total').textContent.trim(),
        victory: document.body.innerText.toLowerCase().includes('corruption purged'),
      }));
      const receipt = await page.evaluate(settlement);
      assert.equal(receipt.records, 1);
      assert.equal(receipt.mode, 'coop');
      assert.equal(receipt.arena, squad ? 'data_core' : 'pit');
      assert.equal(receipt.seat, seat + 1);
      assert.equal(receipt.kills, receipt.entry.kills);
      assert.equal(receipt.level, receipt.entry.level);
      assert.equal(receipt.entry.time, time(result.stats[0]));
      assert.equal(receipt.entry.victory, result.victory);
      assert.equal(receipt.banked, receipt.earned);
      assert.equal(receipt.wallet, receipt.banked);
      assert.equal(receipt.saved, receipt.wallet);
      await page.locator('.loadout-toggle').click();
      await page.locator('.run-report .build').waitFor();
      assert.equal(await page.locator('.run-report .build li .glyph').count(), receipt.gear);
      result.entry = { ...receipt.entry, name: seat ? 'ANON' : 'Alpha' };
      console.log(title, 'result', JSON.stringify({ ...result, levels, abilities, rescues }));
      assert.ok(metrics.length > 0, 'No combat samples for ' + title);
      if (squad && !seat) assert.ok(reloaded, 'The party fell before the host handoff');
      return result;
    }
    const t = time(row.clock);
    if (t > last) {
      last = t;
      lastAt = Date.now();
    }
    // Interrupt a real battle after the first Hydra. A cold reload gives
    // authority to a live guest. Read the old leader's restored seat in the HUD.
    if (squad && !seat && !reloaded && t >= 185 && !row.panel) {
      if (key) await page.keyboard.up(key);
      key = undefined;
      reloaded = true;
      const gear = await page.evaluate(readGear);
      assert.ok(gear.length >= 2, 'No build to restore at handoff');
      const before = performance.now();
      await page.reload();
      await page.locator('.vitals .health[data-seat="1"]').waitFor();
      await page.waitForFunction(
        () =>
          document.querySelectorAll('.squad .mate').length === 3 &&
          !/reconnecting/i.test(document.querySelector('.net-chip')?.textContent ?? ''),
      );
      const restored = await page.evaluate(read);
      assert.ok(time(restored.clock) >= t - 1, 'Party clock rewound on host reload');
      await page.locator('.loadout .weapon').first().waitFor();
      assert.deepEqual(await page.evaluate(readGear), gear, 'Loadout changed on host reload');
      requestedAt = -Infinity;
      const ms = Math.round(performance.now() - before);
      if (httpOnly) assert.ok(ms < 10000, 'Waited for the old polling socket');
      console.log(
        '✓ Host rejoined seat 1 at',
        restored.clock,
        'after reloading at',
        row.clock,
        ms,
        'ms',
      );
      continue;
    }
    if (t - lastLine >= 30) {
      const samples = await page.evaluate(() => window.frameTimes.splice(0));
      samples.sort((a, b) => a - b);
      const p95 = samples.length ? samples[Math.floor(0.95 * samples.length)] : 0;
      const ms = samples.reduce((a, b) => a + b, 0);
      const entry = {
        clock: row.clock,
        hp: row.hp,
        level: row.level,
        kills: row.kills,
        link: row.path,
        fps: Math.round((samples.length * 1000) / ms),
        p95: Math.round(p95),
      };
      console.log(title, JSON.stringify(entry));
      metrics.push(entry);
      lastLine = t;
    }
    if (t - lastShot >= 60 && !row.panel && t >= 1) {
      await shot(page, title + '-' + String(t).padStart(3, '0'));
      lastShot = t;
    }
    if (row.panel && key) {
      await page.keyboard.up(key);
      key = undefined;
    }
    if (row.options.length) {
      const rank = (s) => {
        const i = preferences.findIndex((name) => s.toLowerCase().includes(name));
        return i < 0 ? 100 : i;
      };
      const index = row.options.map((s, i) => [i, rank(s)]).sort((a, b) => a[1] - b[1])[0][0];
      const next = page.locator('.choice-card:not(.proto-card)').nth(index);
      if (await next.isEnabled({ timeout: 650 }).catch(() => false)) {
        await next
          .click({ timeout: 800 })
          .then(() => levels++)
          .catch(() => {});
      }
    } else if (!row.panel) {
      const down = row.hp.startsWith('0/');
      if (down && !wasDown) downAt = t;
      if (wasDown && row.hp && !down) {
        rescues++;
        console.log(title, 'rescued at', row.clock, 'after', t - downAt, 'seconds');
      }
      let move = down ? undefined : keys[(Math.floor(t / 2) + seat) % keys.length];
      if (!down && row.rescue) {
        const { dx, dy } = row.rescue;
        const x = Math.abs(dx),
          y = Math.abs(dy);
        // Labels stagger by 24 px when two pilots are almost on top of each other.
        if (x < 26 && y < 33) move = undefined;
        else if (x > y) move = dx > 0 ? 'KeyD' : 'KeyA';
        else move = dy > 0 ? 'KeyS' : 'KeyW';
      }
      if (move !== key) {
        if (key) await page.keyboard.up(key);
        if (move) await page.keyboard.down(move);
        key = move;
      }
      if (down && !row.following && (!wasDown || t - requestedAt >= 5)) {
        await page.keyboard.press('g');
        requestedAt = t;
      }
      wasDown = down;
      if (row.ready) {
        await page.keyboard.press('Space');
        abilities++;
      }
    }
    assert.ok(!row.chest, 'A co-op cache blocked movement');
    assert.ok(
      Date.now() - lastAt < 25000,
      title + ' stalled at ' + last + 's ' + JSON.stringify(row),
    );
    await page.waitForTimeout(190);
  }
  throw new Error(title + ' did not finish in ' + maxSeconds + ' seconds');
}

await withGame(
  async ({ open, shot, game }) => {
    const start = performance.now();
    const elapsed = () => Math.round((performance.now() - start) / 1000) + 's';
    game.io.on('connection', (socket) => {
      socket.on('disconnecting', (reason) => {
        const seat = socket.data.room?.players.get(socket.data.seatId);
        if (seat && socket.data.room.started)
          console.log('Transport disconnected', seat.name, elapsed(), reason);
      });
      socket.on('seat-live', ({ visible }) => {
        const seat = socket.data.room?.players.get(socket.data.seatId);
        if (!visible && seat) console.log('Pilot suspended', elapsed(), seat.name);
      });
    });
    const config = {
      debug: false,
      quality,
      relay: relayOnly,
      viewport: { width: 1152, height: 720 },
      initialise: observe,
      unlocks: squad
        ? ['ach_win_arena', 'ach_damage_50k', 'ach_level_20', 'ach_kills_10k']
        : undefined,
    };
    const host = await open('Alpha', config);
    if (squad) {
      await host.getByRole('button', { name: /choose arena/i }).click();
      await host.getByRole('button', { name: 'Data Core', exact: true }).click();
      await host.getByRole('button', { name: /choose arena, data core/i }).waitFor();
    }
    await host.getByRole('button', { name: 'Settings', exact: true }).click();
    await host.getByRole('tab', { name: 'Profile' }).click();
    await host.getByRole('radio', { name: 'Callsign' }).click();
    await host.getByRole('button', { name: 'Done', exact: true }).click();
    await host.getByRole('button', { name: /play with friends/i }).click();
    await host.getByRole('button', { name: /host a lobby/i }).click();
    const code = await host.locator('.lobby-code').innerText();
    const party = game.party.rooms.get(code);
    const pages = [host];
    const seats = squad
      ? [
          { name: 'Beta', fighter: 'LASH' },
          { name: 'Coral', fighter: 'NOVA', relay: true },
          { name: 'Delta', fighter: 'TITAN', touch: true, viewport: { width: 390, height: 844 } },
        ]
      : [{ name: 'Beta', relay: relayOnly }];
    for (const { name, fighter, ...options } of seats) {
      const guest = await open(name, { ...config, room: code, ...options });
      if (fighter) {
        await guest.getByRole('button', { name: fighter, exact: true }).click();
        await guest
          .locator('.lobby-chars [aria-label="' + fighter + '"][aria-pressed="true"]')
          .waitFor();
      }
      await guest.getByRole('button', { name: /ready up/i }).click();
      pages.push(guest);
    }
    await host.getByRole('button', { name: /start run/i }).click();
    await Promise.all(
      pages.map(async (p) => {
        const cards = p.locator('.proto-card');
        await cards.first().waitFor();
        assert.equal(
          await p.evaluate(() => !!(window.uiState || window.__coop || window.world)),
          false,
        );
        const items = await cards.allTextContents();
        const i = items.findIndex((s) => /momentum|vampiric|overclock/i.test(s));
        await cards.nth(Math.max(0, i)).click();
        await p.locator('.hud-top time').waitFor();
      }),
    );
    if (squad && !relayOnly) {
      await host.locator('.net-chip').filter({ hasText: /mixed/i }).waitFor();
      await pages[2].locator('.net-chip').filter({ hasText: /relay/i }).waitFor();
      console.log('✓ Data Core, four different fighters and simultaneous direct and relay paths');
    } else if (relayOnly) {
      await Promise.all(
        pages.map((p) => p.locator('.net-chip').filter({ hasText: /relay/i }).waitFor()),
      );
    }
    function checkPolling() {
      const channels = Object.values(game.io.engine.clients).map((c) => c.transport.name);
      assert.deepEqual(
        channels,
        pages.map(() => 'polling'),
      );
      console.log('✓ All', pages.length, 'clients connected over HTTP long polling');
    }
    if (httpOnly) checkPolling();
    const results = await Promise.all(pages.map((p, i) => run(p, i, shot)));
    if (httpOnly) checkPolling();
    assert.equal(results[0].party.length, pages.length);
    for (const result of results.slice(1)) {
      assert.deepEqual(result.party, results[0].party);
      assert.equal(result.stats[0], results[0].stats[0]);
      assert.equal(result.victory, results[0].victory);
    }
    if (time(results[0].stats[0]) >= 30) {
      await Promise.all(pages.map((p) => p.locator('.rank-badge').waitFor()));
      const address = 'http://127.0.0.1:' + game.server.address().port + '/leaderboard';
      const { entries } = await (await fetch(address)).json();
      assert.equal(entries.length, pages.length);
      for (const { entry } of results) {
        const match = entries.findIndex((row) =>
          Object.entries(entry).every(([key, value]) => row[key] === value),
        );
        assert.notEqual(
          match,
          -1,
          'Score did not match the saved receipt ' + JSON.stringify(entry),
        );
        entries.splice(match, 1);
      }
      console.log(
        '✓ Personal loadouts, wallet totals and saved records match every final scoreboard',
      );
      console.log('✓ Each seat posted once under the selected privacy setting and received a rank');
    }
    const leaders = await Promise.all(
      pages.map((p) => p.getByRole('button', { name: /return to lobby/i }).isVisible()),
    );
    assert.equal(leaders.filter(Boolean).length, 1);
    assert.equal(
      leaders.indexOf(true),
      party.players.get(party.hostId).slot,
      'Rematch control disagreed with the server',
    );
    assert.equal(leaders[0], !squad, 'Unexpected party leadership after ' + elapsed());
    await pages[leaders.indexOf(true)].getByRole('button', { name: /return to lobby/i }).click();
    await Promise.all(pages.map((p) => p.locator('.lobby-code').waitFor()));
    console.log(
      '✓ Release co-op completed with identical result and player rows, then returned to the lobby',
    );
  },
  { release: true, httpOnly },
);
