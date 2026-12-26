import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGameServer } from '../server.js';
import { checkServer } from '../scripts/check-server.mjs';
import { runScore } from '../shared/scoring.js';

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'geo-board-'));
  const file = join(root, 'scores.json');
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, file };
}

async function serve(file: string, exercise: (url: string) => Promise<void>) {
  const app = createGameServer({ leaderboardFile: file });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  try {
    const address = app.server.address();
    assert.ok(address && typeof address === 'object');
    await exercise('http://127.0.0.1:' + address.port);
  } finally {
    await app.close();
  }
}

const score = { name: 'Alpha', time: 84, level: 12, character: 'cypher', victory: false };
async function submit(url: string, kills: number) {
  const response = await fetch(url + '/leaderboard', {
    method: 'POST',
    body: JSON.stringify({ ...score, kills }),
  });
  assert.equal(response.status, 200);
  assert.ok((await response.json()).rank > 0);
}

test('concurrent score receipts survive an immediate restart alongside legacy entries', async (t) => {
  const { root, file } = await fixture(t);
  await writeFile(file, JSON.stringify([{ ...score, name: 'Earlier', kills: 1, ts: 123 }]));
  await serve(file, async (url) => {
    await Promise.all(Array.from({ length: 12 }, (_, i) => submit(url, i + 2)));
    // No sleep or polling. The last reply must cover the final disk write.
    assert.equal(JSON.parse(await readFile(file, 'utf8')).length, 13);
    assert.deepEqual(await readdir(root), ['scores.json']);
  });
  await serve(file, async (url) => {
    const { entries } = await (await fetch(url + '/leaderboard')).json();
    assert.equal(entries.length, 13);
    assert.equal(entries.at(-1).name, 'Earlier');
    assert.equal(entries.at(-1).ts, 123);
    assert.deepEqual(
      entries.map((entry: { score: number }) => entry.score),
      Array.from({ length: 13 }, (_, i) => runScore(score.time, 13 - i)),
    );
  });
});

test('an unreadable board remains untouched while play continues in memory', async (t) => {
  const { file } = await fixture(t);
  const damaged = '[{"name":"Earlier",';
  await writeFile(file, damaged);
  await serve(file, async (url) => {
    await assert.rejects(checkServer(url), /Score storage failed/);
    await submit(url, 17);
    assert.equal((await (await fetch(url + '/leaderboard')).json()).total, 1);
    assert.equal(await readFile(file, 'utf8'), damaged);
  });
});

test('a transient write error is reported and the next write saves both scores', async (t) => {
  const { root } = await fixture(t);
  const mount = join(root, 'data');
  const file = join(mount, 'scores.json');
  await serve(file, async (url) => {
    await assert.rejects(checkServer(url), /Score storage failed/);
    assert.deepEqual(await readdir(root), []);
    await submit(url, 33);
    await assert.rejects(checkServer(url), /Score storage failed/);
    await mkdir(mount);
    await submit(url, 44);
    assert.equal((await checkServer(url)).scores, 'file');
    assert.equal(JSON.parse(await readFile(file, 'utf8')).length, 2);
  });
});

test('a late mount merges its prior board once before concurrent results are ranked', async (t) => {
  const { root } = await fixture(t);
  const file = join(root, 'volume', 'scores.json');
  await serve(file, async (url) => {
    await submit(url, 22);
    await mkdir(join(root, 'volume'));
    await writeFile(file, JSON.stringify([{ ...score, name: 'Earlier', kills: 120, ts: 101 }]));
    const ranks = await Promise.all(
      [33, 44, 55].map(async (kills) => {
        const response = await fetch(url + '/leaderboard', {
          method: 'POST',
          body: JSON.stringify({ ...score, kills }),
        });
        return (await response.json()).rank;
      }),
    );
    assert.ok(ranks.every((rank) => rank > 1));
    assert.equal((await checkServer(url)).scores, 'file');
    const saved = JSON.parse(await readFile(file, 'utf8'));
    assert.deepEqual(
      saved.map((row: { kills: number }) => row.kills),
      [120, 55, 44, 33, 22],
    );
    assert.equal(saved[0].ts, 101);
  });
});

test('a damaged board on a late mount is never replaced by a new submission', async (t) => {
  const { root } = await fixture(t);
  const file = join(root, 'volume', 'scores.json');
  await serve(file, async (url) => {
    await submit(url, 8);
    await mkdir(join(root, 'volume'));
    await writeFile(file, '[bad');
    await submit(url, 52);
    await submit(url, 21);
    await assert.rejects(checkServer(url), /Score storage failed/);
    assert.equal(await readFile(file, 'utf8'), '[bad');
    assert.equal((await (await fetch(url + '/leaderboard')).json()).total, 3);
  });
});
