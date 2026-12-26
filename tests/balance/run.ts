/** Optional, offline balance checks. Requires Node 22.15+ and installed dev dependencies.
 * node --import tsx tests/balance/run.ts --seeds=1,2,3 --curves=legacy,live
 * node --import tsx tests/balance/run.ts --styles=adaptive --finale-level=24 --json
 * node --import tsx tests/balance/run.ts --fighters=all --arenas=pit,data_core --styles=orbit --seconds=90
 * node --import tsx tests/balance/run.ts --fighters=rail,nova --seeds=1 --jobs=1
 */
import { execFile } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { RoundResult } from './round.ts';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import type { Profile, Style } from './pilot.ts';
import { CHARACTER_IDS } from '../../shared/protocol.js';

const { values: args } = parseArgs({
  options: {
    seeds: { type: 'string', default: '1,2,3' },
    styles: { type: 'string', default: 'idle,orbit,adaptive' },
    arenas: { type: 'string', default: 'pit' },
    fighters: { type: 'string', default: 'cypher' },
    curves: { type: 'string', default: 'live' },
    hz: { type: 'string', default: '60' },
    seconds: { type: 'string', default: '600' },
    'finale-level': { type: 'string', default: '0' },
    jobs: { type: 'string', default: '2' },
    json: { type: 'boolean', default: false },
  },
});
function integer(s: string, min: number, max: number) {
  const n = Number(s);
  if (!s.trim() || !Number.isSafeInteger(n) || n < min || n > max)
    throw new Error('Expected integer in [' + min + ', ' + max + ']');
  return n;
}
const hz = integer(args.hz, 20, 144);
const seconds = integer(args.seconds, 1, 600);
const finaleLevel = integer(args['finale-level'], 0, 70);
const jobs = integer(args.jobs, 1, 4);
const fighters =
  args.fighters === 'all' ? CHARACTER_IDS : args.fighters.split(',').map((s) => s.trim());
for (const id of fighters) {
  if (!CHARACTER_IDS.includes(id))
    throw new Error('Unknown fighter ' + id + '. Choose all or ' + CHARACTER_IDS.join(', '));
}
const matrix: Profile[] = [];
for (const s of args.seeds.split(',')) {
  const seed = integer(s, 1, 0xffffffff);
  for (const style of args.styles.split(',') as Style[]) {
    if (!['idle', 'orbit', 'adaptive'].includes(style)) throw new Error('Unknown style ' + style);
    for (const curve of args.curves.split(',')) {
      if (curve !== 'legacy' && curve !== 'live') throw new Error('Unknown XP curve ' + curve);
      for (const arena of args.arenas.split(',')) {
        if (arena !== 'pit' && arena !== 'data_core') throw new Error('Unknown arena ' + arena);
        for (const fighter of fighters)
          matrix.push({ seed, style, hz, seconds, curve, finaleLevel, arena, fighter });
      }
    }
  }
}
const start = promisify(execFile);
// A matrix may take minutes while a developer tunes the game. Pin a single
// source snapshot so every profile sees the same rules, even across edits.
const root = fileURLToPath(new URL('../../', import.meta.url));
const fixture = mkdtempSync(join(tmpdir(), 'geo-balance-'));
const round = join(fixture, 'tests/balance/round.ts');
const results: RoundResult[] = new Array(matrix.length);
let next = 0;
async function worker() {
  while (next < matrix.length) {
    const i = next++;
    const { stdout } = await start(
      process.execPath,
      ['--import', 'tsx', round, JSON.stringify(matrix[i])],
      { cwd: fixture, timeout: 300000 },
    );
    const row = JSON.parse(stdout.trim().split('\n').at(-1)!);
    results[i] = row;
  }
}
try {
  for (const part of ['src', 'shared', 'tests/balance', 'package.json', 'tsconfig.json']) {
    cpSync(join(root, part), join(fixture, part), { recursive: true });
  }
  symlinkSync(join(root, 'node_modules'), join(fixture, 'node_modules'), 'junction');
  const workers = await Promise.allSettled(Array.from({ length: jobs }, worker));
  for (const job of workers) if (job.status === 'rejected') throw job.reason;
} finally {
  rmSync(fixture, { recursive: true, force: true });
}
if (args.json) {
  for (const result of results) console.log(JSON.stringify(result));
} else {
  console.log(
    finaleLevel ? 'Boss fixture starting at level ' + finaleLevel : 'Fresh run from the first wave',
  );
  console.table(
    results.map((r) => ({
      seed: r.seed,
      fighter: r.fighter,
      starter: r.starter,
      arena: r.arena,
      style: r.style,
      curve: r.curve,
      protocol: r.protocol,
      result: r.victory ?? r.outcome,
      seconds: r.t,
      hp: r.hp,
      level: r.lv,
      kills: r.kills,
      firstXP: r.firstXP,
      levelUp: r.levelTimes[0] ?? null,
      firstHit: r.firstHit,
      largestDraft: r.maxBurst,
      maxBank: r.maxBank,
      bossDamage: r.bossDamage,
    })),
  );
}
