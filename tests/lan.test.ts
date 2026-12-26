import assert from 'node:assert/strict';
import test from 'node:test';
import { lanHost, startLanGame } from '../scripts/play-lan.mjs';

const en0 = [{ address: '192.168.2.19' }];
const ignored = {
  lo0: [{ address: '127.0.0.1', internal: true }, { address: '::1' }],
  en1: [{ address: '169.254.0.9' }, { address: '2001:db8::2' }, { address: '203.0.113.10' }],
  docker0: [{ address: '172.17.0.1' }],
  utun4: [{ address: '10.20.0.3' }],
};

test('Wi-Fi hosting selects one private interface and avoids VPN and container defaults', () => {
  assert.equal(lanHost({ ...ignored, en0 }), en0[0].address);
  assert.throws(() => lanHost(ignored), /No private/);
  const two = { en0, eth0: [{ address: '172.31.5.7' }] };
  assert.throws(() => lanHost(two), /Multiple networks/);
  assert.equal(lanHost(two, '172.31.5.7'), '172.31.5.7');
  assert.equal(lanHost({ wifi: [{ address: '10.18.23.5' }] }), '10.18.23.5');
});

test('Wi-Fi hosting rejects public, missing, wildcard or malformed addresses and invalid ports', async () => {
  for (const value of [
    '0.0.0.0',
    'localhost',
    '::',
    '192.168.1.20',
    '172.32.1.6',
    '10.888.1.1',
    '203.0.113.10',
    '169.254.0.9',
  ])
    assert.throws(
      () =>
        lanHost(
          { ...ignored, en0, bad: [{ address: '10.888.1.1' }, { address: '172.32.1.6' }] },
          value,
        ),
      /private IPv4/,
    );
  for (const port of [-1, 0, 1.25, NaN, 65536])
    await assert.rejects(startLanGame({ host: '127.0.0.1', port }), /GAME_PORT/);
});
