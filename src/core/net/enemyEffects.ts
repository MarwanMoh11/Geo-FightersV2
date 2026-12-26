import type { Entity } from '../world';
import type { DeathMark } from '../../systems/weaponFields';
import { MAX_PLAYERS } from '../../../shared/protocol.js';

type Seat = { c: string };
export type EnemyEffects = Pick<
  Entity,
  'chill' | 'confusedTimer' | 'leakMark' | 'iceMark' | 'jamMark'
>;
// Shared with weapon fields. A missing/falsy owner means the local player.
export const RETIRED_OWNER = '#retired';
const kinds = ['memory_leak', 'heap_overflow', 'shatter', 'neural_cascade'] as const;
const SLOTS = kinds.length * (MAX_PLAYERS + 1); // Include a retired owner
const MAX_POWER = 1_000_000_000;
const MAX_RADIUS = 64_000;
const CHILL = 1,
  LEAK = 2,
  ICE = 4,
  JAM = 8,
  DEFINE = 32;

// JSON-safe six-bit digits keep the optional extension readable by old GFS v2
// clients. One digit selects the effects and skips 0..2 unmarked rows. A skip
// of 3 escapes to an explicit gap. The order is the packet's enemy order, so
// removals or wire ID gaps require no state from previously received packets.
const digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const codes = new Int8Array(128).fill(-1);
for (let i = 0; i < digits.length; i++) codes[digits.charCodeAt(i)] = i;
function check(ok: boolean): asserts ok {
  if (!ok) throw new RangeError('Invalid enemy effects');
}
function triple(value: number) {
  return digits[value >>> 12] + digits[(value >>> 6) & 63] + digits[value & 63];
}

export class EffectWriter {
  private next = 0;
  private readonly radii = new Uint16Array(SLOTS);
  private readonly powers = new Uint32Array(SLOTS);
  data = '';

  add(index: number, e: EnemyEffects, players: Seat[]) {
    const chill = e.chill ?? 0;
    check(Number.isFinite(chill) && chill >= 0 && chill <= 1);
    const ice = chill > 0 && e.iceMark;
    const jam = (e.confusedTimer ?? 0) > 0 && e.jamMark;
    const mask = (chill ? CHILL : 0) | (e.leakMark ? LEAK : 0) | (ice ? ICE : 0) | (jam ? JAM : 0);
    if (!mask) return;
    const gap = index - this.next;
    check(Number.isInteger(index) && gap >= 0 && index < 8192 && players.length <= MAX_PLAYERS);
    this.next = index + 1;
    this.data += digits[(Math.min(3, gap) << 4) | mask];
    if (gap >= 3) this.data += triple(gap);
    if (chill) {
      const value = Math.max(1, Math.round(chill * 1000));
      this.data += digits[value >>> 6] + digits[value & 63];
    }
    if (e.leakMark) this.mark(e.leakMark, players, LEAK);
    if (ice) this.mark(ice, players, ICE);
    if (jam) this.mark(jam, players, JAM);
  }

  // Within this packet each attack/owner pair remembers its last power and
  // radius. A repeated blast costs one character. Stacked damage redefines it.
  private mark(m: DeathMark, players: Seat[], expected: number) {
    const kind = kinds.indexOf(m.kind as (typeof kinds)[number]);
    check(kind >= 0 && (kind < 2 ? LEAK : kind === 2 ? ICE : JAM) === expected);
    let seat = -1;
    for (let i = 0; i < players.length; i++)
      if (players[i].c === m.owner) {
        seat = i;
        break;
      }
    const slot = (seat + 1) * 4 + kind;
    check(
      Number.isFinite(m.damage) &&
        m.damage >= 0 &&
        m.damage <= MAX_POWER / 1000 &&
        Number.isFinite(m.radius) &&
        m.radius > 0 &&
        m.radius <= MAX_RADIUS / 1000,
    );
    const power = Math.round(m.damage * 1000),
      radius = Math.round(m.radius * 1000);
    check(power >= 0 && power <= MAX_POWER && radius > 0 && radius <= MAX_RADIUS);
    if (this.radii[slot] === radius && this.powers[slot] === power) {
      this.data += digits[slot];
      return;
    }
    this.radii[slot] = radius;
    this.powers[slot] = power;
    this.data +=
      digits[DEFINE | slot] +
      triple(radius) +
      digits[power >>> 24] +
      digits[(power >>> 18) & 63] +
      triple(power & 0x3ffff);
  }
}

export class EffectReader {
  private at = 0;
  private row = -1;
  private mask = 0;
  private readonly data: string;
  private readonly players: Seat[];
  private readonly count: number;
  private readonly radii = new Uint16Array(SLOTS);
  private readonly powers = new Uint32Array(SLOTS);

  constructor(data: string, players: Seat[], count: number) {
    // Header, optional gap, chill, and three independent mark definitions.
    check(typeof data === 'string' && data.length > 0 && data.length <= count * 33);
    this.data = data;
    this.players = players;
    this.count = count;
    this.advance();
  }
  private digit() {
    const value = codes[this.data.charCodeAt(this.at++)];
    check(value >= 0);
    return value;
  }
  private triple() {
    return (this.digit() << 12) | (this.digit() << 6) | this.digit();
  }
  private advance() {
    if (this.at === this.data.length) {
      this.row = -1;
      return;
    }
    const header = this.digit();
    this.mask = header & 15;
    let gap = header >>> 4;
    if (gap === 3) {
      gap = this.triple();
      check(gap >= 3);
    }
    this.row += 1 + gap;
    check(this.mask > 0 && this.row < this.count);
  }
  private mark(expected: number, entity?: EnemyEffects) {
    const code = this.digit();
    const slot = code & 31,
      kind = slot & 3,
      seat = (slot >>> 2) - 1;
    check(
      slot < SLOTS &&
        seat < this.players.length &&
        (kind < 2 ? LEAK : kind === 2 ? ICE : JAM) === expected,
    );
    if (code & DEFINE) {
      const radius = this.triple();
      const power = (this.digit() << 24) | (this.digit() << 18) | this.triple();
      check(radius > 0 && radius <= MAX_RADIUS && power <= MAX_POWER);
      this.radii[slot] = radius;
      this.powers[slot] = power;
    }
    check(this.radii[slot] > 0);
    if (!entity) return;
    const key = expected === LEAK ? 'leakMark' : expected === ICE ? 'iceMark' : 'jamMark';
    const mark = entity[key] ?? (entity[key] = { kind: kinds[kind], damage: 0, radius: 0 });
    mark.kind = kinds[kind];
    // An absent owner would credit the new local player in ownerOf().
    mark.owner = seat < 0 ? RETIRED_OWNER : this.players[seat].c;
    mark.radius = this.radii[slot] / 1000;
    mark.damage = this.powers[slot] / 1000;
  }
  /** Consume every matching row, even when a mirror vanished before promotion. */
  apply(index: number, e?: EnemyEffects) {
    if (this.row !== index) return false;
    let chill = 0;
    if (this.mask & CHILL) {
      chill = (this.digit() * 64 + this.digit()) / 1000;
      check(chill > 0 && chill <= 1);
    }
    if (this.mask & LEAK) this.mark(LEAK, e);
    else if (e) e.leakMark = undefined;
    if (this.mask & ICE) {
      check(chill > 0);
      this.mark(ICE, e);
    } else if (e) e.iceMark = undefined;
    if (this.mask & JAM) this.mark(JAM, e);
    else if (e) e.jamMark = undefined;
    if (e) e.chill = chill;
    this.advance();
    return true;
  }
  validate(rows: readonly { confused?: number }[]) {
    while (this.row >= 0) {
      if (this.mask & JAM) check(Math.round((rows[this.row].confused ?? 0) * 1000) > 0);
      this.apply(this.row);
    }
  }
}

export function clearEffects(e: EnemyEffects) {
  if (e.chill) e.chill = 0;
  if (e.leakMark) e.leakMark = undefined;
  if (e.iceMark) e.iceMark = undefined;
  if (e.jamMark) e.jamMark = undefined;
}
