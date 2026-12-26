import { isThreat, type Threat } from '../runHistory';
import { validLaunch, type Launch } from './launch';
import { validHits } from './hitFeed';
/**
 * One complete world per packet. ID deltas and repeated stats only refer to
 * earlier records in this packet, so an unordered channel can skip any frame.
 * The small, extensible section is UTF-8 JSON. The horde, shards and hostile
 * projectiles use binary records in the same order as the host's ECS queries.
 * Coordinates and velocities have 0.01-unit precision over ±327 units (the
 * arena spans ±70), yaw is in 0.0001 radians, and timers in milliseconds.
 */
import { CHARACTER_IDS, MAX_PLAYERS, MAX_SNAPSHOT_BYTES } from '../../../shared/protocol.js';
import { EffectReader, RETIRED_OWNER } from './enemyEffects';

export { MAX_SNAPSHOT_BYTES };

export interface SnapshotPlayer {
  c: string;
  n: string;
  ch: string;
  p: number[];
  v: number[];
  f: number;
  h: number;
  m: number;
  l: number;
  s: number;
  k: number;
  d: number;
  r: number;
  x: number;
  xm: number;
  dv: number;
  downedBy?: Threat;
  hits?: number[];
  clocks?: number[];
  build?: unknown;
  equipment?: unknown;
  [key: string]: unknown;
}

interface Positioned {
  i: number;
  p: number[];
}

export interface SnapshotEnemy extends Positioned {
  t: string;
  h: number;
  f: number;
  fl: number;
  s: number; // packed ability and vault flags
  m?: number; // max HP at spawn
  sp?: number; // movement speed including wave modifiers
  a?: number; // rotationY in radians
  spawn?: number; // remaining spawn animation in seconds
  wp?: number; // wave damage multiplier
  size?: number;
  value?: number; // XP reward
  arc?: number; // shield arc
  v?: number[]; // active impulse, directed ability or checkpoint
  ability?: number;
  tel?: number;
  contact?: number;
  stun?: number;
  lob?: number;
  shield?: number;
  shieldTime?: number;
  absorb?: number;
  confused?: number;
  by?: number; // index into this frame's player list, -1 if the owner left
  elite?: boolean;
  mini?: boolean;
}

export interface SnapshotXp extends Positioned {
  v: number;
}

export interface SnapshotProjectile extends Positioned {
  v: number[];
  k: number;
  age?: number;
  damage?: number;
  life?: number;
}

export interface SnapshotChest extends Positioned {
  r: string;
  [key: string]: unknown;
}

export interface SnapshotPickup extends Positioned {
  t: string;
  [key: string]: unknown;
}

export interface SnapshotBoss {
  p: number[];
  h: number;
  m: number;
  v?: number[];
  a?: number;
  charge?: number;
  barrage?: number;
  wave?: number;
  spawn?: number;
  contact?: number;
  flash?: number;
  [key: string]: unknown;
}

export interface SnapshotFixture extends Positioned {
  t: 'crate' | 'wave' | 'overclock' | 'defrag' | 'leak';
  a?: number;
  s?: number;
  age?: number;
  hits?: string[]; // party seat ids, never local ECS ids
}

interface Metadata {
  launch?: Launch;
  chestCooldown?: number;
  seq: number;
  epoch?: number;
  bank?: number;
  timers?: { spawnTimer: number; vaultTimer: number; vaultExpiry: number };
  nodes?: { id: string; cd: number; op: boolean; by: string; bn: string }[];
  players: SnapshotPlayer[];
  chests: SnapshotChest[];
  pickups: SnapshotPickup[];
  boss: SnapshotBoss | null;
  bossHealth: { active: boolean; current: number; max: number; [key: string]: unknown };
  gameTime: number;
  fixtures?: SnapshotFixture[];
  /** Optional sparse chill and on-death marks, in this frame's enemy order. */
  enemyEffects?: string;
  [key: string]: unknown;
}

export interface HostSnapshot extends Metadata {
  enemies: SnapshotEnemy[];
  xp: SnapshotXp[];
  ep: SnapshotProjectile[];
}

// Network byte order. Header: "GFS", wire version, total bytes (u32),
// JSON bytes (u32), then enemy, XP and projectile counts (u16 each).
const MAGIC = 0x47465302;
const HEADER_BYTES = 18;
const MAX_JSON_BYTES = 128 * 1024;
const MAX_ROWS = 8192;
const UINT_MAX = 0xffffffff;
const utf8 = new TextEncoder();
const text = new TextDecoder('utf-8', { fatal: true });

// Append only. The low nibble of a tag is the wire type, independent of
// factory module order. The high nibble carries facing, flash and rank flags.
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
const typeCodes = new Map(types.map((type, code) => [type, code]));
const FACING = 16,
  FLASH = 32,
  ELITE = 64,
  MINI = 128;

// The second tag byte marks optional values. Repeating max HP and speed is
// common within a wave. An untouched enemy also needs no current HP field.
const MAX_CHANGED = 1,
  SPEED_CHANGED = 2,
  FULL = 4,
  ANGLE = 8;
const SPAWN = 16,
  POWER_CHANGED = 32,
  EXTRA = 64,
  ABILITY = 128;

// A compact extension is present only when needed. The most common active
// timers fit in a one-byte mask. Base attributes repeat independently by type.
const VELOCITY = 1,
  COOLDOWN = 2,
  TELEGRAPH = 4,
  STUN = 8,
  CONTACT = 16,
  LOB = 32,
  SHIELD = 64;
const CONFUSION = 128,
  OWNER = 256,
  SHIELD_TIME = 512,
  ABSORB = 1024;
const STATS_CHANGED = 2048,
  NOT_ELITE = 4096,
  NOT_MINI = 8192;
const EXTRA_MAX = 16383;

function check(valid: boolean): asserts valid {
  if (!valid) throw new RangeError('Invalid world snapshot');
}

// ECS indexes yield increasing IDs in normal play. Only allocate a duplicate
// check set for out-of-order rows (e.g. when sorting a packet by distance).
function checkRows(rows: Positioned[], limit = MAX_ROWS) {
  check(Array.isArray(rows) && rows.length <= limit);
  let previous = 0;
  let ordered = true;
  for (const row of rows) {
    check(row && Number.isInteger(row.i) && row.i > 0 && row.i <= UINT_MAX);
    if (row.i <= previous) ordered = false;
    previous = row.i;
  }
  if (!ordered) check(new Set(rows.map((row) => row.i)).size === rows.length);
}

function pair(value: number[]) {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1]) &&
    Math.abs(value[0]) <= 1024 &&
    Math.abs(value[1]) <= 1024
  );
}

const bit = (n: number) => n === 0 || n === 1;
const positive = (n: number) => Number.isFinite(n) && n > 0;
const nonnegative = (n: number) => Number.isFinite(n) && n >= 0;
const label = (s: string) => typeof s === 'string' && s.length > 0 && s.length <= 128;
const timer = (s: number) => nonnegative(s) && s <= 60;

function checkMetadata(meta: Metadata) {
  check(meta && Number.isSafeInteger(meta.seq) && meta.seq > 0 && nonnegative(meta.gameTime));
  check(meta.epoch === undefined || (Number.isSafeInteger(meta.epoch) && meta.epoch >= 0));
  if (meta.chestCooldown !== undefined) check(timer(meta.chestCooldown));
  check(meta.bank === undefined || nonnegative(meta.bank));
  if (meta.timers !== undefined) {
    const t = meta.timers;
    // Inactive clocks can have a small negative remainder.
    check(
      t &&
        Number.isFinite(t.spawnTimer) &&
        Number.isFinite(t.vaultTimer) &&
        Number.isFinite(t.vaultExpiry),
    );
  }
  if (meta.nodes !== undefined) {
    check(Array.isArray(meta.nodes) && meta.nodes.length <= 256);
    for (const node of meta.nodes) {
      check(node && label(node.id) && Number.isFinite(node.cd) && typeof node.op === 'boolean');
      check((node.by === '' || label(node.by)) && (node.bn === '' || label(node.bn)));
    }
  }
  const { players, boss, bossHealth, chests, pickups } = meta;
  check(Array.isArray(players) && players.length > 0 && players.length <= MAX_PLAYERS);
  if (meta.launch !== undefined)
    check(meta.gameTime === 0 && validLaunch(meta.launch, players.length));
  const ids = new Set<string>();
  for (const p of players) {
    check(
      p &&
        label(p.c) &&
        p.c !== RETIRED_OWNER &&
        !ids.has(p.c) &&
        label(p.n) &&
        CHARACTER_IDS.includes(p.ch),
    );
    if (p.downedBy !== undefined) check(p.d === 1 && p.h === 0 && isThreat(p.downedBy));
    if (p.hits !== undefined) check(validHits(p.hits));
    check(pair(p.p) && pair(p.v) && bit(p.f) && bit(p.d) && bit(p.dv));
    check(
      Number.isFinite(p.h) &&
        positive(p.m) &&
        Number.isInteger(p.l) &&
        p.l > 0 &&
        p.l <= 9999 &&
        nonnegative(p.s),
    );
    check(nonnegative(p.k) && nonnegative(p.r) && p.r <= 1 && nonnegative(p.x) && positive(p.xm));
    ids.add(p.c);
  }
  check(boss === null || (boss && pair(boss.p) && Number.isFinite(boss.h) && positive(boss.m)));
  if (boss) {
    check(boss.v === undefined || pair(boss.v));
    check(boss.a === undefined || Number.isFinite(boss.a));
    for (const value of [
      boss.charge,
      boss.barrage,
      boss.wave,
      boss.spawn,
      boss.contact,
      boss.flash,
    ]) {
      check(value === undefined || timer(value));
    }
  }
  check(
    bossHealth &&
      typeof bossHealth.active === 'boolean' &&
      Number.isFinite(bossHealth.current) &&
      positive(bossHealth.max),
  );
  checkRows(chests, 1024);
  checkRows(pickups, 1024);
  for (const c of chests) {
    check(pair(c.p) && ['common', 'uncommon', 'rare', 'epic'].includes(c.r));
  }
  for (const p of pickups) {
    check(pair(p.p) && ['medkit', 'magnet', 'bomb', 'key'].includes(p.t));
  }
  if (meta.fixtures !== undefined) {
    checkRows(meta.fixtures, 1024);
    for (const f of meta.fixtures) {
      check(pair(f.p) && ['crate', 'wave', 'overclock', 'defrag', 'leak'].includes(f.t));
      check((f.age === undefined || timer(f.age)) && (f.a === undefined || Number.isFinite(f.a)));
      check(f.s === undefined || positive(f.s));
      if (f.hits !== undefined) {
        check(
          f.t === 'wave' &&
            Array.isArray(f.hits) &&
            f.hits.length <= MAX_PLAYERS &&
            f.hits.every(label) &&
            new Set(f.hits).size === f.hits.length,
        );
      }
    }
  }
}

/** Reuse the write buffer, returning only the occupied bytes to the transports. */
class Writer {
  readonly bytes = new Uint8Array(MAX_SNAPSHOT_BYTES);
  readonly view = new DataView(this.bytes.buffer);
  offset = HEADER_BYTES;

  // Unsigned base-128 integer, one byte for values under 128. Entity IDs
  // generally increase by one. Unsigned wrap also allows arbitrary ordering.
  uint(n: number) {
    while (n >= 128) {
      this.view.setUint8(this.offset++, (n & 127) | 128);
      n >>>= 7;
    }
    this.view.setUint8(this.offset++, n);
  }

  double(n: number) {
    check(Number.isFinite(n));
    this.view.setFloat64(this.offset, n);
    this.offset += 8;
  }

  amount(n: number) {
    // Most HP and XP values are small integers. Preserve negative overkill,
    // fractional damage and large banked shards via an escaped float.
    if (Number.isInteger(n) && n >= 0 && n < UINT_MAX) this.uint(n);
    else {
      this.uint(UINT_MAX);
      this.double(n);
    }
  }

  timer(n: number) {
    check(timer(n));
    this.uint(Math.round(n * 1000));
  }

  signed(n: number, scale: number) {
    const value = Math.round(n * scale);
    check(Number.isFinite(n) && value >= -32768 && value <= 32767);
    this.view.setInt16(this.offset, value);
    this.offset += 2;
  }

  pair(p: number[]) {
    check(pair(p));
    this.signed(p[0], 100);
    this.signed(p[1], 100);
  }

  position(record: Positioned, previous: number) {
    this.uint((record.i - previous) >>> 0);
    this.pair(record.p);
    return record.i;
  }
}

// Solo players and guests never need the host's scratch buffer.
let writer: Writer | undefined;

export function encodeSnapshot(state: HostSnapshot): ArrayBuffer {
  const { enemies, xp, ep, ...meta } = state;
  checkMetadata(meta);
  checkRows(enemies);
  checkRows(xp);
  checkRows(ep);
  if (meta.enemyEffects !== undefined)
    new EffectReader(meta.enemyEffects, meta.players, enemies.length).validate(enemies);
  const json = JSON.stringify(meta);
  const out = (writer ??= new Writer());
  const { read, written } = utf8.encodeInto(
    json,
    out.bytes.subarray(HEADER_BYTES, HEADER_BYTES + MAX_JSON_BYTES),
  );
  check(read === json.length);
  const view = out.view;
  view.setUint32(0, MAGIC);
  view.setUint32(8, written);
  view.setUint16(12, enemies.length);
  view.setUint16(14, xp.length);
  view.setUint16(16, ep.length);
  out.offset = HEADER_BYTES + written;

  const last: SnapshotEnemy[] = [];
  let previous = 0;
  for (const e of enemies) {
    previous = out.position(e, previous);
    const code = typeCodes.get(e.t);
    check(code !== undefined && code < 16 && bit(e.f) && bit(e.fl) && Number.isFinite(e.h));
    check(
      (e.elite === undefined || typeof e.elite === 'boolean') &&
        (e.mini === undefined || typeof e.mini === 'boolean'),
    );
    check(Number.isInteger(e.s) && e.s >= 0 && e.s <= 255);
    check((e.m === undefined || positive(e.m)) && (e.sp === undefined || nonnegative(e.sp)));
    const prior = last[code];
    const extra =
      (e.v !== undefined ? VELOCITY : 0) |
      (e.ability !== undefined ? COOLDOWN : 0) |
      (e.tel !== undefined ? TELEGRAPH : 0) |
      (e.stun !== undefined ? STUN : 0) |
      (e.contact !== undefined ? CONTACT : 0) |
      (e.lob !== undefined ? LOB : 0) |
      (e.shield !== undefined ? SHIELD : 0) |
      (e.shieldTime !== undefined ? SHIELD_TIME : 0) |
      (e.absorb !== undefined ? ABSORB : 0) |
      (e.confused !== undefined ? CONFUSION : 0) |
      (e.by !== undefined ? OWNER : 0) |
      (e.size !== prior?.size || e.value !== prior?.value || e.arc !== prior?.arc
        ? STATS_CHANGED
        : 0) |
      (e.elite === false ? NOT_ELITE : 0) |
      (e.mini === false ? NOT_MINI : 0);
    const flags =
      (e.m !== prior?.m ? MAX_CHANGED : 0) |
      (e.sp !== prior?.sp ? SPEED_CHANGED : 0) |
      (e.h === e.m ? FULL : 0) |
      (e.a !== undefined ? ANGLE : 0) |
      (e.spawn !== undefined ? SPAWN : 0) |
      (e.wp !== prior?.wp ? POWER_CHANGED : 0) |
      (extra ? EXTRA : 0) |
      (e.s ? ABILITY : 0);
    view.setUint8(
      out.offset++,
      code | (e.f ? FACING : 0) | (e.fl ? FLASH : 0) | (e.elite ? ELITE : 0) | (e.mini ? MINI : 0),
    );
    view.setUint8(out.offset++, flags);
    if (flags & MAX_CHANGED) out.double(e.m ?? -1);
    if (flags & SPEED_CHANGED) out.double(e.sp ?? -1);
    if (!(flags & FULL)) out.amount(e.h);
    if (e.a !== undefined) out.signed(e.a, 10000);
    if (e.spawn !== undefined) out.timer(e.spawn);
    if (e.s) view.setUint8(out.offset++, e.s);
    if (flags & POWER_CHANGED) {
      check(e.wp === undefined || nonnegative(e.wp));
      out.double(e.wp ?? -1);
    }
    if (extra) {
      out.uint(extra);
      if (e.v !== undefined) out.pair(e.v);
      if (e.ability !== undefined) out.timer(e.ability);
      if (e.tel !== undefined) out.timer(e.tel);
      if (e.stun !== undefined) out.timer(e.stun);
      if (e.contact !== undefined) out.timer(e.contact);
      if (e.lob !== undefined) out.timer(e.lob);
      if (e.shield !== undefined) {
        check(nonnegative(e.shield));
        out.amount(e.shield);
      }
      if (e.shieldTime !== undefined) out.timer(e.shieldTime);
      if (e.absorb !== undefined) {
        check(nonnegative(e.absorb));
        out.amount(e.absorb);
      }
      if (e.confused !== undefined) out.timer(e.confused);
      if (e.by !== undefined) {
        check(
          Number.isInteger(e.by) &&
            e.by >= -1 &&
            e.by < meta.players.length &&
            e.confused !== undefined,
        );
        out.uint(e.by + 1);
      }
      if (extra & STATS_CHANGED) {
        check(
          (e.size === undefined || positive(e.size)) &&
            (e.value === undefined || nonnegative(e.value)) &&
            (e.arc === undefined || nonnegative(e.arc)),
        );
        out.double(e.size ?? -1);
        out.double(e.value ?? -1);
        out.double(e.arc ?? -1);
      }
    }
    last[code] = e;
  }
  previous = 0;
  for (const x of xp) {
    previous = out.position(x, previous);
    check(nonnegative(x.v));
    out.amount(x.v);
  }
  previous = 0;
  for (const projectile of ep) {
    previous = out.position(projectile, previous);
    out.pair(projectile.v);
    const k = projectile.k;
    check(Number.isInteger(k) && k >= 0 && k <= 0xffffff);
    view.setUint16(out.offset, k >> 8);
    view.setUint8(out.offset + 2, k & 255);
    out.offset += 3;
    view.setUint8(
      out.offset++,
      (projectile.age !== undefined ? 1 : 0) |
        (projectile.damage !== undefined ? 2 : 0) |
        (projectile.life !== undefined ? 4 : 0),
    );
    if (projectile.age !== undefined) out.timer(projectile.age);
    if (projectile.damage !== undefined) {
      check(nonnegative(projectile.damage));
      out.amount(projectile.damage);
    }
    if (projectile.life !== undefined) {
      check(projectile.life >= 0.001);
      out.timer(projectile.life);
    }
  }
  view.setUint32(4, out.offset);
  return out.bytes.buffer.slice(0, out.offset);
}

class Reader {
  readonly view: DataView;
  offset: number;

  constructor(view: DataView, offset: number) {
    this.view = view;
    this.offset = offset;
  }

  uint() {
    let n = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = this.view.getUint8(this.offset++);
      check((shift < 28 || byte <= 15) && (shift === 0 || byte !== 0));
      n |= (byte & 127) << shift;
      if (byte < 128) return n >>> 0;
    }
  }

  double() {
    const n = this.view.getFloat64(this.offset);
    this.offset += 8;
    check(Number.isFinite(n));
    return n;
  }

  amount() {
    const n = this.uint();
    return n === UINT_MAX ? this.double() : n;
  }

  timer() {
    const n = this.uint();
    check(n <= 60_000);
    return n / 1000;
  }

  pair() {
    const { view, offset } = this;
    this.offset += 4;
    return [view.getInt16(offset) / 100, view.getInt16(offset + 2) / 100];
  }

  id(previous: number) {
    return (previous + this.uint()) >>> 0;
  }
}

/** Drop a malformed packet as a unit. Never apply a partially decoded world. */
export function decodeSnapshot(data: ArrayBuffer | ArrayBufferView): HostSnapshot | null {
  try {
    const view = ArrayBuffer.isView(data)
      ? new DataView(data.buffer, data.byteOffset, data.byteLength)
      : new DataView(data);
    check(view.byteLength >= HEADER_BYTES && view.byteLength <= MAX_SNAPSHOT_BYTES);
    check(view.getUint32(0) === MAGIC && view.getUint32(4) === view.byteLength);
    const size = view.getUint32(8);
    const enemyCount = view.getUint16(12);
    const xpCount = view.getUint16(14);
    const epCount = view.getUint16(16);
    check(enemyCount <= MAX_ROWS && xpCount <= MAX_ROWS && epCount <= MAX_ROWS);
    const minimumBytes = HEADER_BYTES + size + enemyCount * 7 + xpCount * 6 + epCount * 13;
    check(size <= MAX_JSON_BYTES && minimumBytes <= view.byteLength);
    const bytes = new Uint8Array(view.buffer, view.byteOffset + HEADER_BYTES, size);
    const meta: Metadata = JSON.parse(text.decode(bytes));
    checkMetadata(meta);
    const input = new Reader(view, HEADER_BYTES + size);
    const enemies: SnapshotEnemy[] = new Array(enemyCount);
    const last: SnapshotEnemy[] = [];
    let i = 0;
    for (let n = 0; n < enemyCount; n++) {
      i = input.id(i);
      const p = input.pair();
      const tag = view.getUint8(input.offset++);
      const code = tag & 15;
      check(code < types.length);
      const flags = view.getUint8(input.offset++);
      const prior = last[code];
      const m = flags & MAX_CHANGED ? input.double() : (prior?.m ?? -1);
      const sp = flags & SPEED_CHANGED ? input.double() : (prior?.sp ?? -1);
      check((m === -1 || positive(m)) && (sp === -1 || nonnegative(sp)));
      check(!(flags & FULL) || m > 0);
      const h = flags & FULL ? m : input.amount();
      const e: SnapshotEnemy = {
        i,
        p,
        t: types[code],
        h,
        f: tag & FACING ? 1 : 0,
        fl: tag & FLASH ? 1 : 0,
        s: 0,
      };
      if (m !== -1) e.m = m;
      if (sp !== -1) e.sp = sp;
      if (flags & ANGLE) {
        e.a = view.getInt16(input.offset) / 10000;
        input.offset += 2;
      }
      if (flags & SPAWN) e.spawn = input.timer();
      if (tag & ELITE) e.elite = true;
      if (tag & MINI) e.mini = true;
      if (flags & ABILITY) e.s = view.getUint8(input.offset++);
      const wp = flags & POWER_CHANGED ? input.double() : (prior?.wp ?? -1);
      check(wp === -1 || nonnegative(wp));
      if (wp !== -1) e.wp = wp;
      const extra = flags & EXTRA ? input.uint() : 0;
      if (flags & EXTRA) {
        check(extra > 0 && extra <= EXTRA_MAX);
        if (extra & VELOCITY) e.v = input.pair();
        if (extra & COOLDOWN) e.ability = input.timer();
        if (extra & TELEGRAPH) e.tel = input.timer();
        if (extra & STUN) e.stun = input.timer();
        if (extra & CONTACT) e.contact = input.timer();
        if (extra & LOB) e.lob = input.timer();
        if (extra & SHIELD) {
          e.shield = input.amount();
          check(nonnegative(e.shield));
        }
        if (extra & SHIELD_TIME) e.shieldTime = input.timer();
        if (extra & ABSORB) {
          e.absorb = input.amount();
          check(nonnegative(e.absorb));
        }
        if (extra & CONFUSION) e.confused = input.timer();
        if (extra & OWNER) {
          e.by = input.uint() - 1;
          check(e.by < meta.players.length && e.confused !== undefined);
        }
        if (extra & NOT_ELITE) {
          check(!(tag & ELITE));
          e.elite = false;
        }
        if (extra & NOT_MINI) {
          check(!(tag & MINI));
          e.mini = false;
        }
      }
      if (extra & STATS_CHANGED) {
        const size = input.double(),
          value = input.double(),
          arc = input.double();
        check(
          (size === -1 || positive(size)) &&
            (value === -1 || nonnegative(value)) &&
            (arc === -1 || nonnegative(arc)),
        );
        if (size !== -1) e.size = size;
        if (value !== -1) e.value = value;
        if (arc !== -1) e.arc = arc;
      } else if (prior) {
        if (prior.size !== undefined) e.size = prior.size;
        if (prior.value !== undefined) e.value = prior.value;
        if (prior.arc !== undefined) e.arc = prior.arc;
      }
      enemies[n] = e;
      last[code] = e;
    }
    const xp: SnapshotXp[] = new Array(xpCount);
    i = 0;
    for (let n = 0; n < xpCount; n++) {
      i = input.id(i);
      const p = input.pair();
      const v = input.amount();
      check(nonnegative(v));
      xp[n] = { i, p, v };
    }
    const ep: SnapshotProjectile[] = new Array(epCount);
    i = 0;
    for (let n = 0; n < epCount; n++) {
      i = input.id(i);
      const p = input.pair();
      const v = input.pair();
      const k = view.getUint16(input.offset) * 256 + view.getUint8(input.offset + 2);
      input.offset += 3;
      const projectile: SnapshotProjectile = { i, p, v, k };
      const flags = view.getUint8(input.offset++);
      check(flags <= 7);
      if (flags & 1) projectile.age = input.timer();
      if (flags & 2) {
        projectile.damage = input.amount();
        check(nonnegative(projectile.damage));
      }
      if (flags & 4) {
        projectile.life = input.timer();
        check(positive(projectile.life));
      }
      ep[n] = projectile;
    }
    check(input.offset === view.byteLength);
    checkRows(enemies);
    checkRows(xp);
    checkRows(ep);
    if (meta.enemyEffects !== undefined)
      new EffectReader(meta.enemyEffects, meta.players, enemies.length).validate(enemies);
    return { ...meta, enemies, xp, ep };
  } catch {
    return null;
  }
}
