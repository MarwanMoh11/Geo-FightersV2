import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import test, { type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createGameServer } from '../server.js';
import { loadWebsite } from '../server/website.js';

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'geo-site-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = pathToFileURL(root + sep);
  const index = '<!doctype html><title>GeoFighters</title>';
  const put = (file: string, bytes: string) => writeFile(join(root, file), bytes);
  await put('index.html', index);
  await mkdir(join(root, 'assets'));
  await put('assets/demo-test.js', 'export const demo = true;');
  await put('assets/other.js', 'unpublished');
  await put('sw.js', '/* worker */');
  return { dir, index, put };
}

test('the split deployment needs no website and a partial client fails at startup', async (t) => {
  const { dir, put } = await fixture(t);
  assert.equal(loadWebsite(dir), undefined);
  await put('files.json', '[]');
  assert.throws(() => loadWebsite(dir), /Missing game index/);
  for (const name of ['server.js', 'assets/.env', 'assets/code.js.map', 'assets/../index.html']) {
    await put('files.json', JSON.stringify(['index.html', name]));
    assert.throws(() => loadWebsite(dir), /Unexpected game file/);
  }
  await put('files.json', JSON.stringify(['index.html', 'icons/missing.png']));
  assert.throws(() => loadWebsite(dir), /ENOENT/);
});

test('one service publishes only listed assets and keeps invites, caching and party APIs working', async (t) => {
  const { dir, index, put } = await fixture(t);
  await put('files.json', JSON.stringify(['index.html', 'assets/demo-test.js', 'sw.js']));
  const game = createGameServer({ website: loadWebsite(dir), leaderboardFile: null });
  t.after(() => game.close());
  game.server.listen(0, '127.0.0.1');
  await once(game.server, 'listening');
  const base = 'http://127.0.0.1:' + game.server.address().port;
  const html = await fetch(base + '/?join=ABCD', { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(html.headers.get('content-encoding'), 'gzip');
  assert.match(html.headers.get('content-type')!, /^text\/html/);
  assert.equal(html.headers.get('cache-control'), 'no-cache');
  assert.equal(await html.text(), index);
  const tag = html.headers.get('etag');
  assert.ok(tag);
  const unchanged = await fetch(base + '/index.html', { headers: { 'If-None-Match': tag } });
  assert.equal(unchanged.status, 304);
  const chunk = await fetch(base + '/assets/demo-test.js', { method: 'HEAD' });
  assert.match(chunk.headers.get('content-type')!, /javascript/);
  assert.match(chunk.headers.get('cache-control')!, /immutable/);
  assert.equal(await chunk.text(), '');
  const worker = await fetch(base + '/sw.js', { headers: { 'Accept-Encoding': 'gzip;q=0' } });
  assert.equal(worker.headers.get('content-encoding'), null);
  assert.equal(worker.headers.get('cache-control'), 'no-cache');
  assert.equal(await worker.text(), '/* worker */');
  for (const path of ['/files.json', '/assets/other.js', '/server.js', '/leaderboard.json']) {
    assert.equal((await fetch(base + path)).status, 404);
  }
  assert.equal((await fetch(base + '/', { method: 'POST' })).status, 404);
  assert.equal((await (await fetch(base + '/health')).json()).protocol, 2);
  assert.deepEqual((await (await fetch(base + '/leaderboard')).json()).entries, []);
});
