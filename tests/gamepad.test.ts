import test from 'node:test';
import assert from 'node:assert/strict';
import { PadButton, PadEdges, samplePad, type PadSample } from '../src/core/gamepad.ts';

function sample(x: number, y: number, pressed: number[] = []) {
  const state: PadSample = { x: 0, y: 0, pressed: 0 };
  const buttons = Array.from({ length: 16 }, (_, i) => ({
    pressed: pressed.includes(i),
    touched: false,
    value: 0,
  }));
  samplePad({ axes: [x, y], buttons }, state);
  return state;
}

test('standard pad reads a radial dead zone, analog speed and safe diagonals', () => {
  assert.equal(sample(0.1, -0.1).x, 0);
  assert.equal(sample(0, 0).direction, undefined);
  assert.equal(sample(Infinity, 1).x, 0);
  assert.equal(sample(NaN, 1).y, 0);
  const half = sample(-0.6, 0);
  assert.ok(Math.abs(half.x + 0.5) < 1e-9);
  assert.equal(half.direction, 'ArrowLeft');
  const diagonal = sample(1, -1);
  assert.ok(Math.abs(Math.hypot(diagonal.x, diagonal.y) - 1) < 1e-9);
  assert.equal(sample(-0.8, 0, [15]).x, 1);
  assert.equal(sample(0, 0, [12]).y, -1);
});
test('a held button never accepts the next dialog or fires twice', () => {
  const detector = new PadEdges();
  const press = sample(0, 0, [0, 3]);
  detector.update(press, true, 0);
  assert.equal(detector.action, PadButton.confirm | PadButton.ping);
  detector.update(press, false, 600);
  assert.equal(detector.action, 0);
  detector.update(sample(0, 0), false, 700);
  detector.update(press, false, 710);
  assert.equal(detector.action, PadButton.confirm | PadButton.ping);
  detector.reset(press.pressed);
  detector.update(press, true, 900);
  assert.equal(detector.action, 0);
});
test('menu movement starts after centering and repeats at navigation speed', () => {
  const detector = new PadEdges();
  const right = sample(1, 0);
  detector.update(right, false, 100);
  detector.update(right, true, 200);
  assert.equal(detector.arrow, undefined);
  detector.update(right, true, 900);
  assert.equal(detector.arrow, undefined);
  detector.update(sample(0, 0), true, 950);
  detector.update(right, true, 1000);
  assert.equal(detector.arrow, 'ArrowRight');
  detector.update(right, true, 1200);
  assert.equal(detector.arrow, undefined);
  detector.update(right, true, 1350);
  assert.equal(detector.arrow, 'ArrowRight');
  detector.update(sample(0, 0, [12]), true, 1355);
  assert.equal(detector.arrow, 'ArrowUp');
});
