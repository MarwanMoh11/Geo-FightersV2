import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_SNAPSHOT_BYTES, MAX_POLL_FRAME_CHARS } from '../shared/protocol.js';
import { decodePollFrame, encodePollFrame } from '../src/core/net/pollFrame';

test('one polling event carries the original bytes through every padding and chunk boundary', () => {
  for (const length of [1, 2, 3, 8191, 8192, 8193, 32768, MAX_SNAPSHOT_BYTES]) {
    const original = Uint8Array.from({ length }, (_, i) => (i * 251 + 113) % 256);
    const encoded = encodePollFrame(original.buffer);
    assert.equal(encoded, Buffer.from(original).toString('base64'));
    assert.deepEqual(decodePollFrame(encoded), original.buffer);
  }
});

test('polling preserves the binary cap, rejecting malformed or noncanonical text', () => {
  const tooBig = Buffer.alloc(MAX_SNAPSHOT_BYTES + 1);
  const over = tooBig.toString('base64');
  assert.equal(over.length, MAX_POLL_FRAME_CHARS, 'Padding alone cannot enforce the byte cap');
  for (const text of [
    '',
    'YQ',
    'YQ=\n',
    'YQ =',
    '====',
    'AA*=',
    'AAA_',
    'AB==',
    'AAB=',
    over,
    over + 'AAAA',
  ])
    assert.equal(decodePollFrame(text), undefined);
  assert.throws(() => encodePollFrame(tooBig.buffer), RangeError);
  assert.throws(() => encodePollFrame(new ArrayBuffer(0)), RangeError);
});
