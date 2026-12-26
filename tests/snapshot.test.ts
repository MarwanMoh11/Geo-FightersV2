import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { addHit, readHits } from '../src/core/net/hitFeed.ts';
import { FrameAssembler, splitFrame } from '../src/core/net/fragments.ts';
import { FrameHistory } from '../src/core/net/frameHistory.ts';
import { EffectReader, EffectWriter } from '../src/core/net/enemyEffects.ts';
import {
  decodeSnapshot,
  encodeSnapshot,
  type HostSnapshot,
  type SnapshotEnemy,
} from '../src/core/net/snapshot.ts';

const types = [
  'glitch',
  'virus',
  'firewall',
  'spitter',
  'stalker',
  'enforcer',
  'colossus',
  'warden',
  'weaver',
  'hydra',
  'overseer',
];

function fixture(): HostSnapshot {
  return {
    seq: 89_001,
    gameTime: 493.241,
    players: [
      {
        c: 'host-id',
        n: 'Player Ω',
        ch: 'cypher',
        p: [3.25, -20.1],
        v: [1, 2],
        f: 1,
        h: 90,
        m: 100,
        l: 24,
        s: 400,
        k: 21,
        d: 0,
        r: 0,
        x: 6,
        xm: 200,
        dv: 0,
        extra: { weapon: 'drone_halo', level: 3 },
      },
      {
        c: 'guest-id',
        n: 'Player 2',
        ch: 'byte',
        p: [5, -22],
        v: [0, 0],
        f: 0,
        h: -7,
        m: 120,
        l: 25,
        s: 420,
        k: 23,
        d: 1,
        r: 0.61,
        x: 0,
        xm: 210,
        dv: 0,
      },
    ],
    enemies: types.map((t, i) => ({
      i: 30_000 + i,
      t,
      p: [i, -0.5],
      h: 10,
      f: i % 2,
      fl: (i + 1) % 2,
      s: i * 21,
    })),
    xp: [{ i: 98, p: [-12.4, 24.82], v: 75_000 }],
    ep: [{ i: 99, p: [5, 66.5], v: [-8.2, 11.11], k: 0xff1122 }],
    chests: [{ i: 100, p: [2, -8], r: 'epic', drops: 3 }],
    pickups: [{ i: 101, p: [65, -58], t: 'key', expires: 50 }],
    boss: { p: [0, 0], h: 999, m: 4000, phase: 2 },
    bossHealth: { active: true, current: 999, max: 4000 },
    extra: { runId: 'run-1', waves: [0, 1, 2] },
  };
}

test('confirmed hits merge nearby rolls, stay bounded and belong to one guest', () => {
  const state = fixture();
  const pilot = {
    position: new Vector3(),
    velocity: new Vector3(),
    netHits: undefined as number[] | undefined,
  };
  addHit(pilot, new Vector3(-7, 0, 5), 3, true, false);
  addHit(pilot, new Vector3(-6.7, 0, 4.9), 11, false, true);
  for (let i = 0; i < 2000; i++) {
    const target = new Vector3(2 * (i % 50) - 50, 0, 2 * Math.floor(i / 50) - 40);
    addHit(pilot, target, 1, true, false);
  }
  addHit(pilot, new Vector3(13, 0, 20), 200, false, false);
  state.players[1].hits = pilot.netHits;
  const packet = decodeSnapshot(encodeSnapshot(state))!;
  assert.equal(packet.players[0].hits, undefined);
  const labels: unknown[][] = [];
  readHits(packet.players[1].hits!, (...args) => labels.push(args));
  assert.equal(labels.length, 6);
  assert.deepEqual(labels[0], [-7, 5, 14, true, true]);
  assert.ok(labels.some((hit) => hit[2] === 200));
  for (const hits of [
    [0, 0],
    [10000, 0, 1, 0],
    [0, 0, 0, 0],
    [0, 0, 1, 9],
    new Array(28).fill(1),
  ]) {
    state.players[1].hits = hits;
    assert.throws(() => encodeSnapshot(state), RangeError);
  }
});

test('round-trips the live enemy roster and extensible JSON metadata over either transport', () => {
  const state = fixture();
  const packet = encodeSnapshot(state);
  assert.ok(packet instanceof ArrayBuffer);
  assert.deepEqual(decodeSnapshot(packet), state);
  const framed = Buffer.concat([Buffer.alloc(17, 0xff), Buffer.from(packet), Buffer.alloc(7)]);
  assert.deepEqual(decodeSnapshot(framed.subarray(17, -7)), state);
  assert.deepEqual(
    decodeSnapshot(new DataView(framed.buffer, framed.byteOffset + 17, packet.byteLength)),
    state,
  );
  assert.deepEqual(encodeSnapshot(state), packet);
});

test('repeated and changed enemy stats, full 32-bit IDs, spawn flags and all ability bits survive loss and reordering', () => {
  const state = fixture();
  const base: SnapshotEnemy = {
    i: 0xffffffff,
    t: 'overseer',
    p: [0, 1],
    h: 75_000,
    m: 75_000,
    f: 0,
    fl: 1,
    s: 255,
    a: -2.7561,
    sp: 2.51,
    elite: false,
    mini: true,
    spawn: 0.35,
  };
  state.enemies = [
    base,
    { ...base, i: 1, h: 34, a: 2.7561, spawn: 0 },
    { ...base, i: 1024, h: 34.5, m: 160, sp: 0, elite: true, mini: false },
    ...state.enemies,
  ];
  const first = encodeSnapshot(state);
  state.seq += 1;
  state.enemies = [];
  state.xp = [];
  state.ep = [];
  state.boss = null;
  state.bossHealth = { active: false, current: 0, max: 1 };
  const empty = encodeSnapshot(state);
  state.seq += 1;
  state.enemies = [{ ...base, sp: 3, m: 80_001 }];
  const latest = encodeSnapshot(state);
  assert.deepEqual(decodeSnapshot(latest), state);
  assert.deepEqual(decodeSnapshot(first)?.enemies[0], base);
  assert.deepEqual(decodeSnapshot(first)?.enemies[2], {
    ...base,
    i: 1024,
    h: 34.5,
    m: 160,
    sp: 0,
    elite: true,
    mini: false,
  });
  assert.deepEqual(decodeSnapshot(empty)?.enemies, []);
  assert.deepEqual(decodeSnapshot(latest), state);
});

test('keeps projection error bounded and refuses out-of-range positions instead of wrapping', () => {
  const state = fixture();
  const enemy = state.enemies[0];
  enemy.p = [69.9349, -68.9351];
  enemy.a = Math.PI;
  enemy.spawn = 0.12345678;
  state.ep[0].v = [3.19345, -79.5432];
  const decoded = decodeSnapshot(encodeSnapshot(state))!;
  assert.deepEqual(decoded.enemies[0].p, [69.93, -68.94]);
  assert.ok(Math.abs(decoded.enemies[0].a! - Math.PI) <= 0.00005);
  assert.ok(Math.abs(decoded.enemies[0].spawn! - enemy.spawn) <= 0.0005);
  assert.deepEqual(decoded.ep[0].v, [3.19, -79.54]);
  for (const bad of [Infinity, -Infinity, NaN, 328, -329]) {
    enemy.p = [bad, 0];
    assert.throws(() => encodeSnapshot(state), RangeError);
  }
});

test('invalid snapshots fail closed, including inconsistent headers, truncated records and non-finite stats', () => {
  const state = fixture();
  state.enemies = [{ ...state.enemies[0], i: 1, m: 10, sp: 1 }];
  const packet = encodeSnapshot(state);
  const cursor = 18 + new DataView(packet).getUint32(8);
  // Truncate every possible byte and repair the declared frame length so
  // the decoder must also verify each individual section and record.
  for (let n = 0; n < packet.byteLength; n++) {
    const prefix = packet.slice(0, n);
    if (n >= 8) new DataView(prefix).setUint32(4, n);
    assert.equal(decodeSnapshot(prefix), null, `truncated at byte ${n}`);
  }
  const mutations: ((view: DataView) => void)[] = [
    (view) => view.setUint8(3, 0xff), // unknown version
    (view) => view.setUint32(4, 0), // frame length mismatch
    (view) => view.setUint32(8, 0xffffff), // impossible JSON size
    (view) => view.setUint16(12, 8193), // row budget exceeded
    (view) => view.setUint16(14, 0), // unclaimed payload
    (view) => view.setUint8(18, 0xff), // broken UTF-8
    (view) => view.setUint8(cursor, 0), // invalid id
    (view) => view.setUint8(cursor + 5, 15), // unknown enemy type
    (view) => view.setFloat64(cursor + 7, NaN), // corrupt max HP
    (view) => view.setFloat64(cursor + 15, Infinity), // corrupt speed
    (view) => new Uint8Array(view.buffer).fill(0x80, cursor, cursor + 5), // oversized integer
  ];
  for (const mutate of mutations) {
    const candidate = packet.slice(0);
    mutate(new DataView(candidate));
    assert.equal(decodeSnapshot(candidate), null, String(mutate));
  }
  assert.deepEqual(decodeSnapshot(packet), state);
});

test('rejects malformed JSON metadata even in a correctly sized frame', () => {
  const original = Buffer.from(encodeSnapshot(fixture()));
  const offset = 18 + original.readUInt32BE(8);
  const badValues: ((m: HostSnapshot) => void)[] = [
    (m) => {
      m.seq = 0;
    },
    (m) => {
      m.players[0].p = [1];
    },
    (m) => {
      m.players[0].r = 2;
    },
    (m) => {
      m.players[0].c = m.players[1].c;
    },
    (m) => {
      m.players = [];
    },
    (m) => {
      m.chests[0].r = 'unknown';
    },
    (m) => {
      m.pickups[0].t = 'unknown';
    },
    (m) => {
      m.boss!.m = 0;
    },
    (m) => {
      m.gameTime = -5;
    },
    (m) => {
      m.bossHealth.max = NaN;
    },
  ];
  for (const mutate of badValues) {
    const meta = JSON.parse(original.toString('utf8', 18, offset));
    mutate(meta);
    const json = Buffer.from(JSON.stringify(meta));
    const packet = Buffer.concat([original.subarray(0, 18), json, original.subarray(offset)]);
    packet.writeUInt32BE(packet.length, 4);
    packet.writeUInt32BE(json.length, 8);
    assert.equal(decodeSnapshot(packet), null, String(mutate));
  }
});

test('refuses duplicate ids within a mirror map, unsupported enemy types and oversized metadata', () => {
  const state = fixture();
  for (const key of ['enemies', 'xp', 'ep', 'chests', 'pickups'] as const) {
    const duplicate = { ...state, [key]: [...state[key], state[key][0]] };
    assert.throws(() => encodeSnapshot(duplicate), RangeError, key);
  }
  const incoming = encodeSnapshot({
    ...state,
    enemies: [1, 2].map((i) => ({ ...state.enemies[0], i })),
  });
  const view = new DataView(incoming);
  // The first row with a one-byte id and HP occupies eight bytes. Zeroing
  // the next id delta makes both rows refer to the same mirror.
  view.setUint8(18 + view.getUint32(8) + 8, 0);
  assert.equal(decodeSnapshot(incoming), null);
  assert.throws(() => encodeSnapshot({ ...state, extra: 'x'.repeat(131073) }), RangeError);
  state.enemies[0].t = 'unknown';
  assert.throws(() => encodeSnapshot(state), RangeError);
});

function crowdedRun(count: number) {
  const state = fixture();
  state.enemies = Array.from({ length: count }, (_, n) => {
    const t = n % 4;
    const hp = [70, 35, 1040, 250][t];
    return {
      i: 30_000 + n * 3,
      p: [(n % 137) - 68, ((n * 31) % 137) - 68],
      t: types[t],
      h: hp - (n % 5 === 0 ? 24 : 0),
      m: hp,
      f: n % 2,
      fl: n % 31 === 0 ? 1 : 0,
      s: t === 3 ? 2 : 0,
      sp: [2.25, 3.5, 1.2, 1.35][t],
      a: ((n % 628) - 314) / 100,
      ...(n < 60 ? { spawn: 0.2 } : {}),
    };
  });
  state.xp = Array.from({ length: 600 }, (_, n) => ({ i: 60_000 + n, p: [10.2, -5], v: 4 }));
  state.ep = Array.from({ length: 120 }, (_, n) => ({ ...state.ep[0], i: 61_000 + n }));
  return state;
}

test('only acknowledged checkpoints are used and late fragments do not break a newer run', () => {
  const host = new FrameHistory();
  const guest = new FrameHistory();
  const state = crowdedRun(1700);
  const first = encodeSnapshot(state);
  host.remember(state, first);
  const seq = state.seq;
  state.seq++;
  const full = encodeSnapshot(state);
  const variants = new Map<number, ArrayBuffer>();
  assert.equal(host.forPeer(guest.acknowledged, full, variants), full);
  assert.equal(host.forPeer(seq - 1, full, variants), full);
  guest.remember(decodeSnapshot(first)!, first);
  const delta = host.forPeer(guest.acknowledged, full, variants);
  assert.ok(delta.byteLength < full.byteLength);
  assert.equal(host.forPeer(seq, full, variants), delta);
  assert.deepEqual(guest.restore(delta), full);
  for (let n = 0; n < 3; n++) {
    state.seq++;
    const next = encodeSnapshot(state);
    host.remember(state, next);
    guest.remember(decodeSnapshot(next)!, next);
  }
  assert.equal(host.forPeer(seq, full, variants), full);
  assert.equal(guest.restore(delta), null);
  assert.equal(guest.acknowledged, state.seq);
  const newer = host.forPeer(guest.acknowledged, full, new Map());
  assert.deepEqual(guest.restore(newer), full);
  assert.equal(guest.restore(newer.slice(0, -1)), null);
  assert.equal(guest.acknowledged, 0);
  guest.clear();
  assert.equal(guest.restore(newer), null);
  assert.equal(guest.restore(full), full);
  const small = fixture();
  host.remember(small, encodeSnapshot(small));
  assert.equal(host.acknowledged, 0);
  assert.equal(host.forPeer(state.seq, full, new Map()), full);
});

test('fits the 2,650-enemy swarm and 600 shards at under 20% of legacy JSON size', (t) => {
  const state = crowdedRun(2650);
  const before = Buffer.byteLength(
    JSON.stringify({
      ...state,
      enemies: state.enemies.map(({ i, t, p, h, f, fl, s }) => ({ i, t, p, h, f, fl, s })),
    }),
  );
  const packet = encodeSnapshot(state);
  assert.deepEqual(decodeSnapshot(packet), state);
  assert.ok(packet.byteLength < before / 5, `${packet.byteLength} of ${before} bytes`);
  t.diagnostic(
    `${state.enemies.length} enemies, ${state.xp.length} shards, ${state.ep.length} bullets: ${before} JSON bytes, ${packet.byteLength} binary bytes`,
  );
});

test('handles frames larger than 64 KiB without losing the tail', () => {
  const state = crowdedRun(7900);
  const packet = encodeSnapshot(state);
  assert.ok(packet.byteLength > 65535);
  assert.deepEqual(decodeSnapshot(packet), state);
});

test('a fresh RTC snapshot reconstructs after a dropped fragment and matches the relay payload', () => {
  const state = crowdedRun(2650);
  const receiver = new FrameAssembler();
  const stale = splitFrame(encodeSnapshot(state), state.seq);
  assert.ok(stale.length > 1);
  for (const fragment of stale.slice(1)) assert.equal(receiver.receive(fragment, 0), null);

  state.seq++;
  state.enemies[0].h--;
  state.xp.shift();
  const latest = encodeSnapshot(state);
  const packets = splitFrame(latest, state.seq).reverse();
  let full: ArrayBuffer | null = null;
  for (const packet of packets) full = receiver.receive(packet, 34);
  assert.ok(full);
  assert.deepEqual(decodeSnapshot(full), state);
  assert.deepEqual(decodeSnapshot(Buffer.from(latest)), state);
  assert.equal(receiver.receive(stale[0], 35), null);
});

test('wave and elite stats repeat by type while transient attack state remains per enemy', () => {
  const state = fixture();
  const fighter = {
    i: 1,
    t: 'weaver',
    p: [-4.27, 20.42],
    h: 154.75,
    m: 624,
    sp: 2.32,
    a: -2.7,
    f: 0,
    fl: 1,
    s: 98,
    spawn: 0.312,
    wp: 3.82,
    size: 2.45,
    value: 144,
    arc: Math.PI * 0.6,
    v: [0.11, -12.54],
    ability: 1.23,
    tel: 0.12,
    contact: 0.34,
    stun: 0.225,
    lob: 0.15,
    shield: 43.75,
    shieldTime: 0.91,
    absorb: 13.6,
    confused: 2.98,
    by: 1,
    elite: true,
    mini: false,
  };
  state.enemies = [
    fighter,
    { ...fighter, i: 2, t: 'enforcer', size: 1.55, arc: 0.8, by: -1 },
    {
      i: 3,
      t: 'weaver',
      p: [1, 5],
      f: 1,
      fl: 0,
      s: 0,
      h: 624,
      m: 624,
      sp: 2.32,
      wp: fighter.wp,
      size: fighter.size,
      value: fighter.value,
      arc: fighter.arc,
    },
    { i: 4, t: 'weaver', p: [1, 2], f: 1, fl: 0, s: 0, h: 13 },
    { ...fighter, i: 5, shield: 0, by: 0, elite: false, mini: true },
  ];
  state.ep = [{ ...state.ep[0], life: 3.25, age: 1.923, damage: 43.5 }];
  state.fixtures = [
    { i: 11, p: [0, 1], t: 'wave', age: 0.6, hits: ['host-id'] },
    { i: 12, p: [4, 3], t: 'crate', s: 1.2, a: 1.4 },
  ];
  state.epoch = 99;
  state.nodes = [{ id: 'armory', cd: 0, op: false, by: '', bn: '' }];
  state.bank = 250;
  state.timers = { spawnTimer: 6.443, vaultTimer: 99.62, vaultExpiry: -0.01 };
  Object.assign(state.boss!, {
    v: [-0.4, 0.1],
    a: 0.5,
    charge: 0.004,
    barrage: 1.196,
    spawn: 0.765,
    wave: 7.42,
    contact: 0.22,
    flash: 0.03,
  });
  assert.deepEqual(decodeSnapshot(encodeSnapshot(state)), state);

  for (const bad of [
    { wp: NaN },
    { wp: -1 },
    { size: 0 },
    { value: -1 },
    { arc: -1 },
    { v: [0, Infinity] },
    { ability: 60.01 },
    { shield: -1 },
    { absorb: -1 },
    { by: -2 },
    { by: state.players.length },
    { confused: undefined },
  ]) {
    assert.throws(
      () => encodeSnapshot({ ...state, enemies: [{ ...fighter, ...bad }] }),
      RangeError,
    );
  }
  for (const bad of [{ life: 0 }, { damage: -1 }, { age: 61 }]) {
    assert.throws(() => encodeSnapshot({ ...state, ep: [{ ...state.ep[0], ...bad }] }), RangeError);
  }
});

test('malformed timers, checkpoints and attack extensions fail before application', () => {
  const state = fixture();
  state.enemies = [{ i: 1, t: 'virus', p: [0, 0], h: 4, f: 0, fl: 0, s: 0, confused: 1, by: 1 }];
  state.xp = [];
  state.ep = [];
  const packet = encodeSnapshot(state);
  const view = new DataView(packet);
  const row = 18 + view.getUint32(8);
  // One eight-byte base record, a two-byte extension, one second and the owner.
  assert.equal(view.getUint8(row + 12), 2);
  for (const [index, value] of [
    [8, 0],
    [9, 128],
    [12, 3],
  ]) {
    const bad = packet.slice(0);
    new DataView(bad).setUint8(row + index, value);
    assert.equal(decodeSnapshot(bad), null);
  }
  const invalid = [
    { epoch: -1 },
    { bank: -1 },
    { timers: {} },
    { nodes: [null] },
    { boss: { ...state.boss, charge: -0.4 } },
    { boss: { ...state.boss, v: [1] } },
    { fixtures: [{ i: 1, p: [0, 0], t: 'wave', hits: ['guest-id', 'guest-id'] }] },
    { fixtures: [{ i: 1, p: [0, 0], t: 'crate', hits: [] }] },
    { fixtures: [{ i: 1, p: [0, 0], t: 'wave', hits: [1] }] },
    { fixtures: [{ i: 1, p: [0, 0], t: 'defrag', age: 61 }] },
  ];
  for (const fields of invalid) {
    const base = Buffer.from(packet);
    const meta = { ...JSON.parse(base.toString('utf8', 18, row)), ...fields };
    const json = Buffer.from(JSON.stringify(meta));
    const bad = Buffer.concat([base.subarray(0, 18), json, base.subarray(row)]);
    bad.writeUInt32BE(bad.length, 4);
    bad.writeUInt32BE(json.length, 8);
    assert.equal(decodeSnapshot(bad), null, JSON.stringify(fields));
  }
});

test('respects row and byte budgets and reuses the writer after an overflow', () => {
  const state = crowdedRun(8192);
  const limit = encodeSnapshot(state);
  assert.equal(decodeSnapshot(limit)?.enemies.length, 8192);
  assert.throws(
    () =>
      encodeSnapshot({
        ...state,
        enemies: [...state.enemies, { ...state.enemies[0], i: 999_999 }],
      }),
    RangeError,
  );
  const full = state.enemies.map((e, n) => ({
    ...e,
    wp: 1 + n / 8192,
    size: 1 + n / 8192,
    value: n,
    sp: n / 2048,
    m: 1 + n,
    h: 0.25,
    v: [-2.22, 1.33],
    ability: 0.4,
    shield: 0.33,
  }));
  assert.throws(() => encodeSnapshot({ ...state, enemies: full }), RangeError);
  assert.deepEqual(encodeSnapshot(state), limit);
});

test('sparse effect metadata stays GFS v2 compatible and validates owners, timers and references', () => {
  const state = fixture();
  const ordinary = encodeSnapshot(state);
  assert.deepEqual(encodeSnapshot({ ...state, enemyEffects: undefined }), ordinary);
  const effects = new EffectWriter();
  const leak = {
    kind: 'memory_leak' as const,
    damage: 8.125,
    radius: 1.235,
    owner: state.players[1].c,
  };
  effects.add(8, { chill: 0.00001, leakMark: leak }, state.players);
  effects.add(10, { leakMark: leak }, state.players);
  const packet = encodeSnapshot({ ...state, enemyEffects: effects.data });
  assert.equal(new DataView(packet).getUint32(0), 0x47465302);
  const decoded = decodeSnapshot(packet)!;
  assert.equal(decoded.enemyEffects, effects.data);
  // Older readers see the same rows and can ignore the extra metadata field.
  const body = (data: ArrayBuffer) => Buffer.from(data, 18 + new DataView(data).getUint32(8));
  assert.deepEqual(body(packet), body(ordinary));
  const reader = new EffectReader(decoded.enemyEffects!, decoded.players, decoded.enemies.length);
  const row = {};
  assert.equal(reader.apply(8, row), true);
  assert.deepEqual(row, { chill: 0.001, leakMark: leak, iceMark: undefined, jamMark: undefined });
  assert.equal(reader.apply(9, {}), false);
  assert.equal(reader.apply(10, row), true);

  const one = new EffectWriter();
  one.add(0, { leakMark: leak }, state.players);
  const jam = new EffectWriter();
  jam.add(0, { jamMark: { ...leak, kind: 'neural_cascade' }, confusedTimer: 1 }, state.players);
  const invalidSeat = structuredClone(state);
  invalidSeat.players[0].c = '#retired';
  assert.throws(() => encodeSnapshot(invalidSeat), RangeError);
  const expired = structuredClone(state);
  expired.enemies[0].confused = 0.00001;
  assert.throws(() => encodeSnapshot({ ...expired, enemyEffects: jam.data }), RangeError);
  const meta = Buffer.from(ordinary);
  const prior = JSON.parse(meta.toString('utf8', 18, 18 + meta.readUInt32BE(8)));
  const bad: unknown[] = [
    null,
    [],
    {},
    '',
    'A',
    'B__',
    'BAA',
    'B!A',
    'BΩA',
    'CA',
    'wAAA',
    'x___A',
    'xAAABAQ',
    // Missing, out-of-party and wrong-slot mark definitions. The second digit
    // packs the definition flag, owner+1 and kind.
    'CM',
    'Cs' + one.data.slice(2),
    'Cq' + one.data.slice(2),
    one.data.slice(0, 2) + 'AAA' + one.data.slice(5),
    one.data.slice(0, 5) + '_____',
    jam.data, // the corresponding enemy is not confused
    ...Array.from({ length: one.data.length - 1 }, (_, i) => one.data.slice(0, i + 1)),
  ];
  for (const enemyEffects of bad) {
    const json = Buffer.from(JSON.stringify({ ...prior, enemyEffects }));
    const frame = Buffer.concat([meta.subarray(0, 18), json, body(ordinary)]);
    frame.writeUInt32BE(frame.length, 4);
    frame.writeUInt32BE(json.length, 8);
    assert.equal(decodeSnapshot(frame), null, JSON.stringify(enemyEffects));
    assert.throws(
      () => encodeSnapshot({ ...state, enemyEffects: enemyEffects as string }),
      RangeError,
    );
  }
  for (const diff of [
    { damage: NaN },
    { damage: 1_000_001 },
    { damage: -1 },
    { radius: 0 },
    { radius: 65 },
    { kind: 'neural_cascade' as const },
  ])
    assert.throws(
      () => new EffectWriter().add(0, { leakMark: { ...leak, ...diff } }, state.players),
      RangeError,
    );
  for (const chill of [NaN, Infinity, -0.5, 1.2])
    assert.throws(() => new EffectWriter().add(0, { chill }, state.players), RangeError);
});

test('full effect coverage fits the arena cap, including unique stacks and the last protocol row', () => {
  for (const count of [2650, 8192]) {
    const state = crowdedRun(count);
    state.players.push({ ...state.players[0], c: 'three' }, { ...state.players[1], c: 'four' });
    const effects = new EffectWriter();
    for (let i = 0; i < count; i++) {
      const other = count === 2650 ? i / 1000 : 0;
      const effect = {
        chill: 1,
        confusedTimer: 1,
        leakMark: {
          kind: 'heap_overflow' as const,
          owner: 'four',
          damage: 1_000_000 - other,
          radius: 64,
        },
        jamMark: { kind: 'neural_cascade' as const, owner: 'three', damage: 5 + other, radius: 2 },
        iceMark: {
          kind: 'shatter' as const,
          owner: state.players[1].c,
          damage: 3 + other,
          radius: 1.5,
        },
      };
      state.enemies[i].confused = 1;
      effects.add(i, effect, state.players);
    }
    const plain = encodeSnapshot(state);
    const decorated = encodeSnapshot({ ...state, enemyEffects: effects.data });
    assert.equal(effects.data.length, count === 2650 ? count * 30 : count * 6 + 24);
    assert.ok(decorated.byteLength - plain.byteLength < 80_000);
    assert.equal(decodeSnapshot(decorated)?.enemyEffects, effects.data);
    const distant = new EffectWriter();
    distant.add(count - 1, { chill: 0.5 }, state.players);
    assert.equal(distant.data.length, 6);
    const last = decodeSnapshot(encodeSnapshot({ ...state, enemyEffects: distant.data }))!;
    assert.equal(last.enemyEffects, distant.data);
    state.enemies.pop();
    assert.throws(() => encodeSnapshot({ ...state, enemyEffects: distant.data }), RangeError);
  }
});

test('a checkpoint carries a bounded squad countdown only before combat', () => {
  const initial = fixture();
  initial.gameTime = 0;
  const total = initial.players.length;
  initial.launch = { ready: 0, total, seconds: 14 };
  assert.deepEqual(decodeSnapshot(encodeSnapshot(initial))?.launch, initial.launch);
  for (const invalid of [
    { ready: 0, total: total + 1, seconds: 12 },
    { ready: total, total, seconds: 12 },
    { ready: -1, total, seconds: 12 },
    { ready: 0, total, seconds: 21 },
    { ready: 0, total, seconds: 0 },
    { ready: 0, total, seconds: 2.5 },
  ])
    assert.throws(() => encodeSnapshot({ ...initial, launch: invalid }));
  assert.throws(() => encodeSnapshot({ ...initial, gameTime: 0.1 }));
});
