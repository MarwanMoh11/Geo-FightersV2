import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createGameServer } from '../server.js';
import { PROTOCOL_VERSION } from '../shared/protocol.js';
import { checkServer, publicOrigin } from '../scripts/check-server.mjs';
import { releaseZip } from '../scripts/release-zip.mjs';

test('reproducible archives refresh equal-size files in an incremental Docker build', () => {
  const list = 'server/site/files.json';
  const oldFiles = Buffer.from('["index.html","assets/App-11111111.js"]');
  const newFiles = Buffer.from('["index.html","assets/App-22222222.js"]');
  const worker = Buffer.from('const cache = "game"');
  const before = releaseZip({ [list]: oldFiles, 'server/site/sw.js': worker });
  const after = releaseZip({ [list]: newFiles, 'server/site/sw.js': worker });
  assert.equal(oldFiles.length, newFiles.length);
  // Offsets 10–13 of the first local ZIP header store the DOS time and date.
  const stamp = (zip: Uint8Array) => Buffer.from(zip).readUInt32LE(10);
  assert.notEqual(stamp(before), stamp(after));
  assert.deepEqual(after, releaseZip({ 'server/site/sw.js': worker, [list]: newFiles }));
});

test('release endpoints must be public origins or local test servers', () => {
  assert.equal(publicOrigin('https://GAME.example/'), 'https://game.example');
  assert.equal(publicOrigin('http://127.0.0.1:4173'), 'http://127.0.0.1:4173');
  for (const input of [
    'http://example.org',
    'https://user:pw@game.example',
    'https://example.org/path',
    'https://example.org?a=b',
    'file:///tmp/game',
    'javascript:void(0)',
    'game.example',
  ])
    assert.throws(() => publicOrigin(input));
});

test('release preflight checks protocol, origins, scores and relay configuration', async (t) => {
  const origin = 'https://play.example';
  const app = createGameServer({ leaderboardFile: null, origins: origin });
  t.after(() => app.close());
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const endpoint = 'http://127.0.0.1:' + app.server.address().port;
  const report = await checkServer(endpoint, origin);
  assert.equal(report.protocol, PROTOCOL_VERSION);
  assert.equal(report.origin, origin);
  assert.equal(report.base, endpoint);
  assert.equal(report.scores, 'memory');
  await assert.rejects(checkServer(endpoint, 'https://wrong.example'), /403/);
});

test('release preflight rejects a healthy server with an incompatible protocol', async (t) => {
  const app = createServer((_, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, protocol: 1 }));
  });
  t.after(() => app.close());
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const addr = app.address();
  assert.ok(addr && typeof addr !== 'string');
  await assert.rejects(checkServer('http://127.0.0.1:' + addr.port), /Incompatible party server/);
});
