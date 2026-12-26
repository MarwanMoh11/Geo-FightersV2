import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { FramePacker, unpackFrame } from '../src/core/net/packedFrame.ts';
import { frameChecksum } from '../src/core/net/frameChecksum.ts';
import { FrameAssembler, splitFrame } from '../src/core/net/fragments.ts';

function sample(len = 24576) {
  const bytes = new Uint8Array(len);
  new DataView(bytes.buffer).setUint32(0, 0x47464401);
  for (let i = 4; i < bytes.length; i++) bytes[i] = (Math.floor(i / 333) + (i % 113)) % 251;
  return bytes.buffer;
}
test('one packed update serves several peers and interoperates with ordinary raw DEFLATE', () => {
  const packer = new FramePacker();
  const frame = sample();
  const packed = packer.pack(frame);
  assert.ok(packed.byteLength < frame.byteLength * 0.5);
  assert.equal(packer.pack(frame), packed);
  const wire = new Uint8Array(packed);
  assert.ok(inflateRawSync(wire.subarray(12)).equals(new Uint8Array(frame)));
  const wrapper = new Uint8Array(wire.length + 10);
  wrapper.set(wire, 7);
  assert.deepEqual(
    unpackFrame(new DataView(wrapper.buffer, 7, wire.length)),
    new Uint8Array(frame),
  );
  packer.clear();
  assert.notEqual(packer.pack(frame), packed);
});
test('ordinary packets and tiny or exceptional frames pass through without allocating', () => {
  const packer = new FramePacker();
  for (const size of [10, 1000, 131073, 524288]) {
    const frame = sample(size);
    assert.equal(packer.pack(frame), frame);
    assert.equal(unpackFrame(frame), frame);
  }
  const noisy = new Uint8Array(2048);
  let r = 83;
  for (let i = 0; i < noisy.length; i++) {
    r = (Math.imul(r, 1664525) + 1013904223) >>> 0;
    noisy[i] = r >>> 24;
  }
  assert.equal(packer.pack(noisy.buffer), noisy.buffer);
});
test('a packed envelope rejects truncation, incorrect length, overflow, nesting and corruption', () => {
  const frame = sample();
  const pack = new FramePacker().pack(frame);
  for (const size of [1, 4, 8, 12, 15, Math.floor(pack.byteLength / 2)])
    assert.equal(unpackFrame(pack.slice(0, size)), null);
  for (const size of [0, 1000, frame.byteLength - 1, frame.byteLength + 1, 131073, 0xffffffff]) {
    const bad = pack.slice(0);
    new DataView(bad).setUint32(4, size);
    assert.equal(unpackFrame(bad), null);
  }
  // Even a sender who supplies the correct checksum for a short prefix
  // cannot turn an overflowing block into a valid truncated frame.
  const overflow = pack.slice(0);
  const size = frame.byteLength - 24;
  new DataView(overflow).setUint32(4, size);
  new DataView(overflow).setUint32(8, frameChecksum(new DataView(frame, 0, size)));
  assert.equal(unpackFrame(overflow), null);
  const nested = sample();
  new DataView(nested).setUint32(0, 0x47465a01);
  assert.equal(unpackFrame(new FramePacker().pack(nested)), null);
  new DataView(pack).setUint32(8, 0);
  assert.equal(unpackFrame(pack), null);
});
test('an out-of-order packed horde is reassembled before decoding', () => {
  const frame = sample(115000);
  const bytes = new Uint8Array(frame);
  let r = 41;
  for (let i = 16; i < bytes.length; i += 2) {
    r = (Math.imul(r, 1664525) + 1013904223) >>> 0;
    bytes[i - 1] = 0;
    bytes[i] = r >>> 24;
  }
  const packed = new FramePacker().pack(frame);
  assert.ok(packed !== frame);
  const parts = splitFrame(packed, 73).reverse();
  assert.ok(parts.length > 1);
  const receiver = new FrameAssembler();
  for (const part of parts.slice(0, -1)) assert.equal(receiver.receive(part, 10), null);
  const packet = receiver.receive(parts.at(-1)!, 15);
  assert.ok(packet);
  assert.deepEqual(unpackFrame(packet), bytes);
});
