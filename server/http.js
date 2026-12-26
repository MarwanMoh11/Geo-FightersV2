import { runScore } from '../shared/scoring.js';
import { accessSync, constants, readFileSync } from 'node:fs';
import { access, readFile, rename, writeFile } from 'node:fs/promises';
import { createHmac } from 'node:crypto';
import { dirname } from 'node:path';
import { BlockList, isIP } from 'node:net';
import { CHARACTER_IDS, PROTOCOL_VERSION } from '../shared/protocol.js';

// --- NAME MODERATION ------------------------------------------------------
// Player-supplied names reach two public surfaces: the global leaderboard and
// the co-op lobby roster. Both are visible to strangers, on a portal whose
// audience skews young, so neither can take raw input.
//
// Matching is done on a NORMALISED copy — lowercased, leet-substituted, and
// stripped to bare letters — so the usual evasions ("f_u_c_k", "5h1t",
// "b.i.t.c.h") collapse onto the same string as the plain spelling.
const LEET = {
  4: 'a',
  '@': 'a',
  3: 'e',
  1: 'i',
  '!': 'i',
  '|': 'i',
  0: 'o',
  5: 's',
  $: 's',
  7: 't',
  8: 'b',
  9: 'g',
  6: 'g',
};

function normaliseForMatch(s) {
  return s
    .toLowerCase()
    .replace(/[4@31!|05$78963]/g, (c) => LEET[c] ?? c)
    .replace(/[^a-z]/g, '');
}

// Tier 1 — matched anywhere in the normalised name. Reserved for terms with no
// plausible innocent substring use.
const BLOCKED_SUBSTRING = [
  'nigger',
  'nigga',
  'faggot',
  'retard',
  'chink',
  'spic',
  'kike',
  'tranny',
  'rape',
  'rapist',
  'nazi',
  'hitler',
  'pedo',
  'paedo',
  'incest',
  'molest',
  'cunt',
  'fuck',
  'shit',
  'bitch',
  'whore',
  'slut',
  'penis',
  'vagina',
  'pussy',
  'wank',
  'jizz',
  'porn',
  'blowjob',
  'handjob',
];

// Tier 2 — must match the WHOLE normalised name. These appear inside ordinary
// words (assassin, class, hello, shell, dammit, analysis), so substring
// matching them would reject perfectly reasonable handles.
const BLOCKED_EXACT = [
  'ass',
  'anal',
  'hell',
  'damn',
  'crap',
  'tit',
  'tits',
  'sex',
  'butt',
  'arse',
  // Substring-matching these would take Cumbria, cumulus, Dickens and Hancock
  // with them — all plausible 12-character handles.
  'cum',
  'dick',
  'cock',
];

/**
 * Clamp, strip and moderate a player-supplied name.
 *
 * Returns `fallback` rather than rejecting the whole request: a flagged name
 * still gets its score or its lobby seat, just anonymously. Rejecting would
 * also tell an attacker exactly which spellings get through.
 */
export function sanitizeName(raw, fallback = 'ANON') {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw
    .slice(0, 12)
    .replace(/[^\w -]/g, '')
    .trim();
  if (!cleaned) return fallback;
  const normalised = normaliseForMatch(cleaned);
  if (!normalised) return fallback;
  if (BLOCKED_EXACT.includes(normalised)) return fallback;
  if (BLOCKED_SUBSTRING.some((term) => normalised.includes(term))) return fallback;
  return cleaned;
}

const BOARD_CAP = 100;
const TEN_MINUTES = 600_000;
const compareRuns = (a, b) =>
  b.score - a.score || Number(b.victory) - Number(a.victory) || b.kills - a.kills || a.ts - b.ts;

function savedScores(text) {
  const data = JSON.parse(text);
  if (!Array.isArray(data)) throw new Error('Expected a score list.');
  return data
    .filter((e) => validEntry(e) && Number.isFinite(e.ts))
    .map((e) => ({ ...entryFor(e), ts: e.ts }))
    .sort(compareRuns)
    .slice(0, BOARD_CAP);
}

// Self-reported arcade scores, never suitable for cash prizes. A mounted
// LEADERBOARD_FILE survives restarts. Writes are serialized, atomic and
// coalesced so an active board cannot block the real-time relay.
function createBoard(file) {
  let entries = [];
  let storage = file ? 'file' : 'memory';
  let canSave = !!file;
  let missing = false;
  let recovering;
  let writes = Promise.resolve();
  let nextBatch;
  try {
    if (file) entries = savedScores(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') missing = true;
    else {
      // Preserve an unreadable score file for recovery. A fresh score must
      // never replace a whole board after a bad mount or interrupted restore.
      canSave = false;
      storage = 'error';
      console.warn('[board] Could not read saved scores. File left untouched.');
    }
  }
  if (canSave) {
    // ENOENT also means the storage volume itself may be missing. Atomic
    // replacement needs a writable parent. Check it without writing a probe
    // score, and let a real submission recover after a delayed mount.
    try {
      accessSync(dirname(file), constants.W_OK | constants.X_OK);
    } catch {
      storage = 'error';
      console.warn('[board] Score directory unavailable. Check the storage mount.');
    }
  }
  // A volume mounted after startup can bring back a previous leaderboard.
  // Read it once before ranking the first new score. Share the read between
  // simultaneous pilots so none of the old entries are duplicated.
  async function reopen() {
    try {
      await access(dirname(file), constants.W_OK | constants.X_OK);
    } catch {
      storage = 'error';
      return;
    }
    try {
      const previous = savedScores(await readFile(file, 'utf8'));
      entries = entries.concat(previous).sort(compareRuns).slice(0, BOARD_CAP);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        canSave = false;
        storage = 'error';
        console.warn('[board] Restored scores unreadable. File left untouched.');
      }
    }
    missing = false;
  }
  function persist() {
    if (missing || !canSave || nextBatch) return nextBatch;
    // New submissions during a write share the next write and its promise.
    // HTTP replies wait only for the batch containing their own score.
    nextBatch = writes = writes.then(async () => {
      nextBatch = undefined;
      try {
        await writeFile(file + '.tmp', JSON.stringify(entries), { flush: true });
        await rename(file + '.tmp', file);
        storage = 'file';
      } catch {
        if (storage !== 'error')
          console.warn('[board] Persistence unavailable. Keeping scores in memory.');
        storage = 'error';
      }
    });
    return nextBatch;
  }
  return {
    get storage() {
      return storage;
    },
    get(limit) {
      return { entries: entries.slice(0, limit), total: entries.length };
    },
    async add(raw) {
      if (missing) {
        recovering ??= reopen().finally(() => (recovering = undefined));
        await recovering;
      }
      const entry = entryFor(raw);
      entries.push(entry);
      entries.sort(compareRuns);
      if (entries.length > BOARD_CAP) entries.length = BOARD_CAP;
      const rank = entries.indexOf(entry) + 1;
      const result = { rank, total: entries.length };
      if (rank || storage === 'error') await persist();
      return result;
    },
  };
}

function validEntry(raw) {
  return (
    raw &&
    typeof raw === 'object' &&
    typeof raw.name === 'string' &&
    Number.isFinite(raw.time) &&
    raw.time >= 30 &&
    raw.time <= 36000 &&
    Number.isInteger(raw.level) &&
    raw.level >= 1 &&
    raw.level <= 999 &&
    Number.isInteger(raw.kills) &&
    raw.kills >= 0 &&
    raw.kills <= 1_000_000 &&
    CHARACTER_IDS.includes(raw.character) &&
    typeof raw.victory === 'boolean'
  );
}
function entryFor(raw) {
  return {
    name: sanitizeName(raw.name),
    time: Math.floor(raw.time),
    score: runScore(raw.time, raw.kills, raw.victory),
    level: raw.level,
    kills: raw.kills,
    character: raw.character,
    victory: raw.victory,
    ts: Date.now(),
  };
}

const internal = new BlockList();
for (const [net, prefix] of [
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
])
  internal.addSubnet(net, prefix);
internal.addAddress('::1', 'ipv6');
internal.addSubnet('fc00::', 7, 'ipv6');
internal.addSubnet('fe80::', 10, 'ipv6');
const plain = (ip = '') => ip.replace(/^::ffff:(?=\d+\.)/i, '');
const isInternal = (ip) => internal.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');

/**
 * The address to count requests against. A fixed hop count wins when set.
 * Otherwise trust forwarding headers only from a private-network peer, then
 * walk back past its internal proxies. A public peer can't choose its bucket.
 */
export function clientAddress(req, hops = process.env.TRUST_PROXY_HOPS) {
  const chain = String(req.headers['x-forwarded-for'] ?? '')
    .split(',')
    .map((v) => plain(v.trim()));
  let ip = plain(req.socket.remoteAddress);
  if (hops) return (Number(hops) > 0 && chain.at(-Number(hops))) || ip;
  while (isIP(ip) && isInternal(ip) && isIP(chain.at(-1) ?? '')) ip = chain.pop();
  return ip;
}

export function createHttpHandler({
  allow,
  website,
  leaderboardFile = process.env.LEADERBOARD_FILE || './leaderboard.json',
}) {
  const board = createBoard(leaderboardFile);
  const requests = new Map();
  function limited(req, kind, limit) {
    const ip = clientAddress(req);
    const now = Date.now();
    const key = kind + '-' + ip;
    const stamps = (requests.get(key) ?? []).filter((t) => now - t < TEN_MINUTES);
    if (stamps.length >= limit) return true;
    if (requests.size >= 5000 && !requests.has(key)) requests.delete(requests.keys().next().value);
    requests.set(key, [...stamps, now]);
    return false;
  }
  return (req, res) => {
    const origin = req.headers.origin;
    if (!allow(origin)) {
      res.writeHead(403);
      res.end();
      return;
    }
    const headers = {
      'Access-Control-Allow-Origin': origin || '*',
      Vary: 'Origin',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json',
    };
    function json(status, value) {
      res.writeHead(status, headers);
      res.end(JSON.stringify(value));
    }
    if (req.method === 'OPTIONS') return json(204, null);
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      return json(400, { error: 'Invalid URL' });
    }
    if (website?.(req, res, url.pathname)) return;
    if (req.method === 'GET' && url.pathname === '/health')
      return json(200, { ok: true, protocol: PROTOCOL_VERSION, scores: board.storage });
    if (req.method === 'GET' && url.pathname === '/ice') {
      const { TURN_SECRET, TURN_URLS } = process.env;
      if (!TURN_SECRET || !TURN_URLS) return json(200, { iceServers: [] });
      if (limited(req, 'ice', 40)) return json(429, { error: 'Try again later.' });
      // Standard coturn REST credentials. Only the server sees TURN_SECRET.
      const username = String(Math.floor(Date.now() / 1000) + 3600);
      const urls = TURN_URLS.split(',')
        .map((u) => u.trim())
        .filter((u) => /^turns?:/.test(u));
      const credential = createHmac('sha1', TURN_SECRET).update(username).digest('base64');
      return json(200, { iceServers: [{ urls, username, credential }] });
    }
    if (url.pathname === '/leaderboard' && req.method === 'GET') {
      const limit = Math.max(
        1,
        Math.min(BOARD_CAP, Number.parseInt(url.searchParams.get('limit'), 10) || 25),
      );
      return json(200, board.get(limit));
    }
    if (url.pathname === '/leaderboard' && req.method === 'POST') {
      if (limited(req, 'score', 20)) return json(429, { error: 'Try again later.' });
      let body = '';
      let size = 0;
      req.setEncoding('utf8');
      req.on('data', (chunk) => {
        size += Buffer.byteLength(chunk);
        if (size <= 2048) body += chunk;
      });
      req.on('end', async () => {
        if (size > 2048) return json(413, { error: 'Score too large.' });
        let raw;
        try {
          raw = JSON.parse(body);
        } catch {
          /* invalid */
        }
        if (!validEntry(raw)) return json(400, { error: 'Invalid score.' });
        json(200, { ok: true, ...(await board.add(raw)) });
      });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { ...headers, 'Content-Type': 'text/plain' });
      res.end('Geo-Fighters V2.0 Multiplayer Server\n');
      return;
    }
    json(404, { error: 'Not found.' });
  };
}
