import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FrameAssembler, splitFrame } from '../src/core/net/fragments.ts';
import { MAX_SNAPSHOT_BYTES } from '../shared/protocol.js';

test('small updates pass through unchanged, large snapshots survive reordered and duplicated fragments', () => {
  const assembler = new FrameAssembler();
  const small = new Uint8Array([10, 20, 30, 40]).buffer;
  assert.equal(assembler.receive(splitFrame(small, 1)[0], 0), small);
  const large = Uint8Array.from({ length: MAX_SNAPSHOT_BYTES }, (_, i) => i % 251).buffer;
  const parts = splitFrame(large, 2).reverse();
  assert.ok(parts.length > 3);
  assert.equal(assembler.receive(parts[0], 1), null);
  let restored = null;
  for (const part of parts) restored = assembler.receive(part, 2);
  assert.deepEqual(restored, large);
  assert.equal(assembler.receive(parts[0], 3), null);
});
test('a lost packet, expired frame or malformed header never blocks a fresh update', () => {
  const assembler = new FrameAssembler();
  const large = new Uint8Array(26000).buffer;
  const [a, b] = splitFrame(large, 10);
  assert.equal(assembler.receive(a, 0), null);
  assert.equal(assembler.receive(b, 500), null);
  const bogus = splitFrame(large, 11)[0];
  new DataView(bogus).setUint16(10, 65535);
  assert.equal(assembler.receive(bogus, 501), null);
  const [c, d] = splitFrame(large, 12);
  assert.equal(assembler.receive(d, 502), null);
  assert.deepEqual(assembler.receive(c, 503), large);
  assert.equal(assembler.receive(a, 504), null);
  assert.throws(() => splitFrame(new ArrayBuffer(MAX_SNAPSHOT_BYTES + 1), 13));
});
