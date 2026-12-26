/** Keep a Socket.IO handshake pending. No remote requests, simulation clock
 * changes or network hooks in the client. The long version outlasts the old
 * 22-second deadline and a typical sleeping server's 50-second warmup. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { withGame } from './harness.mjs';
import { conditionRtc } from './netConditions.mjs';

const long = process.env.GEO_COLD_START === '1';
await withGame(
  async ({ open, game, url, shot }) => {
    const host = await open('Orbit', { debug: false, initialise: conditionRtc });
    await host.getByRole('button', { name: /play with friends/i }).click();
    await host.getByRole('button', { name: /host a lobby/i }).click();
    const code = await host.locator('.lobby-code').innerText();
    const guest = await open('Wing', {
      debug: false,
      initialise: conditionRtc,
      touch: true,
      viewport: { width: 320, height: 568 },
    });
    const lobby = () => game.party.rooms.get(code);
    let sleeping = true;
    const pending = [];
    game.io.use((socket, next) => {
      if (sleeping)
        pending.push(() => {
          if (socket.conn.readyState === 'open') next();
        });
      else next();
    });
    await guest.goto(url + '?join=' + code);
    const waiting = guest.getByRole('heading', { name: 'Waiting for server' });
    await waiting.waitFor({ timeout: 12000 });
    assert.ok(pending.length > 0);
    assert.equal(lobby().players.size, 1);
    await shot(guest, 'server-cold');
    const cancel = guest.getByRole('button', { name: 'Cancel' });
    assert.ok(await cancel.isVisible());
    await cancel.tap();
    assert.equal(await guest.getByLabel('Room code').inputValue(), code);
    const join = guest.getByRole('button', { name: 'Join', exact: true });
    await join.tap();
    await guest.getByRole('heading', { name: 'Connecting', exact: true }).waitFor();
    if (long) {
      await guest.getByText(/Still trying/).waitFor({ timeout: 62000 });
      await shot(guest, 'server-slow');
    } else {
      await waiting.waitFor();
    }
    assert.equal(lobby().players.size, 1);
    sleeping = false;
    for (const resume of pending) resume();
    assert.equal(await guest.locator('.lobby-code').innerText(), code);
    assert.equal(lobby().players.size, 2);
    assert.equal(game.party.rooms.size, 1);
    assert.ok(!guest.url().includes('join='));
    console.log(
      '✓ Cold server, cancelled invite, preserved code and single successful retry after',
      long ? '55s' : '4s',
    );

    // A proxy can leave WebSocket upgrades pending instead of refusing
    // them. Hold the actual HTTP upgrade, without touching regular polling.
    const late = await open('Third', { debug: false, relay: true });
    const held = [];
    let blocked = true;
    game.io.engine.use((req, _res, next) => {
      if (!blocked || req._query?.transport !== 'websocket') return next();
      held.push(() => {
        if (!req.socket.destroyed) next();
      });
    });
    const start = performance.now();
    let connection;
    const sent = { polling: 0, binary: 0 };
    const inputs = { polling: 0, websocket: 0 };
    const pilot = () => [...lobby().players.values()].find((p) => p.name === 'Third');
    const clock = (min) =>
      late.waitForFunction((threshold) => {
        const time = document.querySelector('.hud-top time')?.textContent ?? '';
        const [m, s] = time.split(':').map(Number);
        return m * 60 + s >= threshold;
      }, min);
    try {
      await late.goto(url + '?join=' + code);
      await late.locator('.lobby-code').waitFor({ timeout: 12000 });
      assert.ok(held.length, 'Expected a pending WebSocket handshake');
      assert.equal(lobby().players.size, 3);
      connection = pilot().socket.conn;
      assert.equal(connection.transport.name, 'polling');
      console.log(
        '✓ Joined over HTTP with an unanswered WebSocket in',
        Math.round(performance.now() - start),
        'ms',
      );
      // Keep the WebSocket probe pending through launch. The production
      // guest must decode live polling frames, then binary frames on the
      // very same socket, while its own movement reports keep flowing.
      connection.on('packetCreate', ({ type, data }) => {
        if (type !== 'message') return;
        if (
          connection.transport.name === 'polling' &&
          typeof data === 'string' &&
          data.includes('"host-state-update"') &&
          data.includes('"state":"')
        )
          sent.polling++;
        else if (connection.transport.name === 'websocket' && Buffer.isBuffer(data)) sent.binary++;
      });
      pilot().socket.on('client-update', () => inputs[connection.transport.name]++);
      for (const p of [guest, late]) await p.getByRole('button', { name: /ready up/i }).click();
      await host.getByRole('button', { name: /start run/i }).click();
      await Promise.all([host, guest, late].map((p) => p.locator('.proto-card').first().click()));
      await clock(1);
      assert.equal(connection.transport.name, 'polling');
      assert.ok(sent.polling > 3 && inputs.polling > 3, JSON.stringify({ sent, inputs }));
    } finally {
      blocked = false;
      for (const release of held) release();
    }
    if (connection.transport.name === 'polling')
      await once(connection, 'upgrade', { signal: AbortSignal.timeout(10000) });
    assert.equal(connection.transport.name, 'websocket');
    await clock(4);
    assert.equal(lobby().players.size, 3);
    assert.equal(pilot().socket.conn, connection);
    assert.ok(pilot().synced);
    assert.ok(sent.binary > 3 && inputs.websocket > 3, JSON.stringify({ sent, inputs }));
    assert.equal(await late.locator('.squad .mate').count(), 2);
    console.log('✓ Live combat switched from polling to WebSocket on the same connection', {
      sent,
      inputs,
    });
  },
  { release: true },
);
