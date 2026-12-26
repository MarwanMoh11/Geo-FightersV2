import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import { world } from '../../src/core/world.ts';
import { TRACK_HALF_WIDTH } from '../../src/systems/eventSites.ts';
import type { MapEvents } from '../../src/systems/MapEventSystem.ts';
import { markAt } from '../../src/systems/strikes.ts';
import { makePilot } from './pilot.ts';

// The same seed and initial heading take the pilot east on a clear deck.
function destination(live?: MapEvents['live']) {
  const input = { x: 1, y: 0, isShooting: false };
  const player = { position: new Vector3(), velocity: new Vector3(), input };
  makePilot(player, 'adaptive', 1, () => ({ turn: 0, relay: false, live })).move(0);
  return { x: input.x * 3.5, z: input.y * 3.5 };
}

test('the adaptive pilot avoids a live Leak but still crosses friendly fields', (t) => {
  const clear = destination();
  assert.deepEqual(clear, { x: 3.5, z: 0 });
  const zone = world.add({
    isAnomaly: true,
    anomalyType: 'leak',
    size: 6,
    position: new Vector3(clear.x, 0, clear.z),
    velocity: new Vector3(),
  });
  t.after(() => world.remove(zone));
  const move = destination();
  assert.ok(Math.abs(move.x - clear.x) > 3 || Math.abs(move.z - clear.z) > 3);
  zone.anomalyType = 'defrag';
  assert.deepEqual(destination(), clear);
  zone.anomalyType = 'overclock';
  assert.deepEqual(destination(), clear);
});

test('the adaptive pilot clears the tracks and avoids strikes until detonation', () => {
  const track = destination({ k: 'maglev', at: 0, x: 0, z: 0 });
  assert.ok(Math.abs(track.z) > TRACK_HALF_WIDTH);
  const marks = [{ x: 5.2, z: 0 }];
  const strike = { k: 'strike' as const, at: 0, ...marks[0], marks, spent: false };
  assert.ok(markAt(marks, destination()));
  assert.equal(markAt(marks, destination(strike)), undefined);
  assert.deepEqual(destination({ ...strike, spent: true }), destination());
});

test('idle and keyboard orbit ignore arena warnings', () => {
  for (const style of ['idle', 'orbit'] as const) {
    const input = { x: 0, y: 0, isShooting: false };
    const player = { position: new Vector3(), velocity: new Vector3(), input };
    const pilot = makePilot(player, style, 1, () => assert.fail('unexpected warning lookup'));
    pilot.move(0);
    assert.deepEqual([input.x, input.y], style === 'idle' ? [0, 0] : [1, 0]);
  }
});
