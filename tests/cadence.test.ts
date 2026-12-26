import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NetworkCadence } from '../src/core/net/cadence.ts';
import { RATE_LIMITS } from '../shared/protocol.js';

test('host starts and stops bypass a tick without a catch-up burst or stick noise', () => {
  const link = new NetworkCadence();
  const step = (x: number, dt = 1 / 60) => link.tick(dt, true, 2048, x, 0);
  assert.equal(step(0), false);
  assert.equal(step(0), true);
  assert.equal(step(1), true);
  assert.equal(step(-1, 0.0166), false);
  assert.equal(step(-1, 0.0166), true);
  assert.equal(step(0), true);
  assert.equal(step(0), false);
  assert.equal(step(0), true);
  assert.equal(step(0.1), false);
  assert.equal(step(0.1), true);
});

test('steady snapshots stay at 30 Hz and large waves respect 20 Hz even on sharp turns', () => {
  for (const hz of [30, 60, 90, 120, 144, 165, 240]) {
    for (const heavy of [false, true]) {
      const link = new NetworkCadence();
      let sent = 0;
      for (let i = 0; i < hz * 10; i++) {
        const x = heavy ? (i % 2 ? -1 : 1) : 0;
        if (link.tick(1 / hz, true, heavy ? 20_001 : 20_000, x, 0)) sent++;
      }
      assert.equal(sent, heavy ? 200 : 300, 'Display rate ' + hz);
    }
  }
});

test('continuous direction changes fit the relay limits at common display rates', () => {
  for (const host of [true, false]) {
    for (const hz of [60, 90, 120, 144, 165, 240]) {
      const link = new NetworkCadence();
      const stamps: number[] = [];
      const limit = RATE_LIMITS[host ? 'host-update' : 'client-update'];
      let now = 0;
      let last = 0;
      let x = 1;
      for (let i = 0; i < hz * 8; i++) {
        const dt = (1 + 0.005 * Math.sin(i)) / hz;
        now += dt;
        if (!link.tick(dt, host, 5000, x, 0)) continue;
        assert.ok(now - last <= 1 / 30 + 1.01 / hz, 'Skipped a movement tick');
        last = now;
        x = -x;
        stamps.push(now);
        if (stamps.length > limit) assert.ok(now - stamps.shift()! >= 1, 'Exceeded relay limit');
      }
    }
  }
});
