import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowsGameHost, isPortalFamily, frameHosts } from '../src/core/portalHosts';

test('deployment hosts, portal frames and optional hostnames use domain boundaries', () => {
  for (const host of [
    'arcade.itch.zone',
    'demo.netlify.app',
    'localhost',
    '127.0.0.1',
    '[::1]',
    '192.168.1.56',
    '172.18.0.1',
    'marwanmoh11.github.io',
  ]) {
    assert.equal(allowsGameHost(host), true, host);
    assert.equal(isPortalFamily(host), false, host);
  }
  const hosts = frameHosts('example.org', [
    'null',
    'https://www.crazygames.com/game/geofighters',
    'about:blank',
  ]);
  assert.deepEqual(hosts, ['example.org', 'www.crazygames.com']);
  assert.ok(hosts.some(isPortalFamily));
  assert.ok(allowsGameHost('play.example.com', 'games.example.com, Play.Example.com'));
  for (const name of [
    'localhost.other.org',
    'arcade.github.io.invalid',
    'notcrazygames.com',
    'play.example.com.extra',
    '127.0.0.1.fake.net',
    '172.32.0.1',
  ]) {
    assert.equal(allowsGameHost(name, 'play.example.com'), false, name);
  }
  assert.deepEqual(
    frameHosts('arcade.net', ['https://foreign.net/path/crazygames.com?ref=github.io']),
    ['arcade.net', 'foreign.net'],
  );
});
