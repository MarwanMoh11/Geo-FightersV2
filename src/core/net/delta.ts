/**
 * Optional lossless transport compression for complete GFS v2 snapshots.
 *
 * Send an ordinary frame periodically. Both ends keep makeDeltaBase(seq, frame)
 * for that sequence in the current room epoch. Use encodeDelta only after the
 * recipient acknowledges that frame. A null result means send the original.
 * For incoming GFD packets look up deltaBaseSeq, call decodeDelta, then pass
 * the restored bytes through the normal decodeSnapshot validation. Drop a
 * missing base and request another ordinary frame. Never chain delta packets.
 * One base and one encoded packet can be shared by peers on the same sequence.
 */
import { frameChecksum } from './frameChecksum';
import { decodeSnapshot, type HostSnapshot, MAX_SNAPSHOT_BYTES } from './snapshot';

type Bytes = ArrayBuffer | ArrayBufferView;
const MAGIC = 0x47464401; // GFD v1
const GFS = 0x47465302;
const HEADER = 20; // magic, base seq, base checksum, output length, output checksum
const GFS_HEADER = 18;
const MAX_ROWS = 8192;

function bytes(data: Bytes) {
  return ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data);
}
function view(data: Uint8Array) {
  return new DataView(data.buffer, data.byteOffset, data.byteLength);
}
function check(valid: boolean): asserts valid {
  if (!valid) throw new RangeError('Invalid snapshot delta');
}

class Cursor {
  readonly v: DataView;
  at: number;
  constructor(data: Uint8Array, at: number) {
    this.v = view(data);
    this.at = at;
  }
  uint() {
    let n = 0;
    for (let shift = 0; shift <= 28; shift += 7) {
      const b = this.v.getUint8(this.at++);
      if (shift === 28) check(b <= 15);
      n |= (b & 127) << shift;
      if (b < 128) return n >>> 0;
    }
    throw new RangeError('Invalid integer');
  }
  amount() {
    if (this.uint() === 0xffffffff) this.at += 8;
  }
}

/** Only the byte boundaries are needed. A different GFS version falls back
 * to ordinary snapshots. Leave extensible metadata opaque. */
class Rows extends Cursor {
  readonly enemies: number;
  readonly shotsAt: number;
  readonly count: number;
  start = 0;
  pos = 0;
  angle = 0;
  id = 0;
  extra = 0;
  extraAt = 0;
  constructor(data: Uint8Array) {
    super(data, GFS_HEADER);
    const v = this.v;
    check(v.getUint32(0) === GFS && v.getUint32(4) === data.length);
    this.at += v.getUint32(8);
    this.enemies = v.getUint16(12);
    const xp = v.getUint16(14);
    this.shotsAt = this.enemies + xp;
    const shots = v.getUint16(16);
    this.count = this.shotsAt + shots;
    check(
      this.at <= data.length && this.enemies <= MAX_ROWS && xp <= MAX_ROWS && shots <= MAX_ROWS,
    );
  }
  next(index: number) {
    this.start = this.at;
    if (index === this.enemies || index === this.shotsAt) this.id = 0;
    const diff = this.uint();
    this.id += diff;
    // The game's ECS sends ascending wire IDs within each section. Reordered
    // rows are legal GFS and simply use the ordinary transport path.
    check(diff !== 0 && this.id <= 0xffffffff);
    this.pos = this.at;
    this.at += 4;
    this.angle = 0;
    this.extra = 0;
    if (index >= this.shotsAt) {
      this.at += 7; // velocity and color
      const flags = this.v.getUint8(this.at++);
      check(flags < 8);
      if (flags & 1) this.uint();
      if (flags & 2) this.amount();
      if (flags & 4) this.uint();
    } else if (index >= this.enemies) {
      this.amount();
    } else {
      const flags = this.v.getUint8(this.at + 1);
      this.at += 2;
      if (flags & 1) this.at += 8; // max HP
      if (flags & 2) this.at += 8; // speed
      if (!(flags & 4)) this.amount();
      if (flags & 8) {
        this.angle = this.at;
        this.at += 2;
      }
      if (flags & 16) this.uint();
      if (flags & 128) this.at++;
      if (flags & 32) this.at += 8; // wave power
      if (flags & 64) {
        this.extraAt = this.at;
        const extra = this.uint();
        this.extra = extra;
        check(extra <= 16383);
        if (extra & 1) this.at += 4;
        for (let mask = 2; mask <= 32; mask *= 2) if (extra & mask) this.uint();
        if (extra & 64) this.amount();
        if (extra & 512) this.uint();
        if (extra & 1024) this.amount();
        if (extra & 128) this.uint();
        if (extra & 256) this.uint();
        if (extra & 2048) this.at += 24;
      }
    }
    check(this.at <= this.v.byteLength);
  }
}

export interface DeltaBase {
  readonly seq: number;
  readonly sum: number;
  readonly data: Uint8Array;
  readonly view: DataView;
  readonly enemies: number;
  readonly shotsAt: number;
  readonly metadata: Uint32Array;
  readonly ids: Uint32Array;
  readonly starts: Uint32Array;
  readonly positions: Uint32Array;
  readonly angles: Uint32Array;
}

// A bounded four-byte lookup finds unchanged JSON spans even when a variable
// length number or a checkpoint-only player loadout has shifted the next field.
const dictionaryBits = 11;
function metadataSlot(v: DataView, i: number) {
  return Math.imul(v.getUint32(i), 0x9e3779b1) >>> (32 - dictionaryBits);
}

/** Build once per chosen ordinary frame. Optionally pass the exact state used
 * to encode this frame, or its validated decode, to avoid decoding it again.
 * The index owns its bytes and never mutates the supplied frame or state. */
export function makeDeltaBase(seq: number, frame: Bytes, state?: HostSnapshot): DeltaBase | null {
  try {
    if (
      !Number.isInteger(seq) ||
      seq < 1 ||
      seq > 0xffffffff ||
      frame.byteLength > MAX_SNAPSHOT_BYTES
    )
      return null;
    const snapshot = state ?? decodeSnapshot(frame);
    if (!snapshot || snapshot.seq !== seq) return null;
    const src = bytes(frame),
      rows = new Rows(src);
    if (
      snapshot.enemies.length !== rows.enemies ||
      snapshot.xp.length !== rows.shotsAt - rows.enemies ||
      snapshot.ep.length !== rows.count - rows.shotsAt
    )
      return null;
    const data = new Uint8Array(src.length);
    const metadata = new Uint32Array(1 << dictionaryBits);
    // Keep the first match of a repeating pattern. Choosing its last four
    // bytes would force a long unchanged run of enemy effects into literals
    // after an isolated change near the beginning.
    for (let i = rows.at - 4; i >= GFS_HEADER; i--) metadata[metadataSlot(rows.v, i)] = i;
    let at = copy(data, 0, src, 0, rows.at);
    const ids = new Uint32Array(rows.count);
    const starts = new Uint32Array(rows.count + 1);
    const positions = new Uint32Array(rows.count);
    const angles = new Uint32Array(rows.count);
    for (let i = 0; i < rows.count; i++) {
      rows.next(i);
      const shift = rows.start - at;
      ids[i] = rows.id;
      starts[i] = at;
      positions[i] = rows.pos - shift;
      angles[i] = rows.angle && rows.angle - shift;
      // Full checkpoints include velocity on every enemy for promotion.
      // Strip it from the reference where ordinary sends omit it. Retain the
      // exact remaining wire bytes, including all extensible metadata.
      const e = snapshot.enemies[i];
      if (
        rows.extra & 1 &&
        e.t !== 'spitter' &&
        !(rows.extra & 8) &&
        !(e.s & 4) &&
        (e.s & 24) !== 16
      ) {
        const end = rows.extraAt + (rows.extra >= 128 ? 2 : 1);
        at = copy(data, at, src, rows.start, rows.extra === 1 ? rows.extraAt : end);
        if (rows.extra === 1) data[positions[i] + 5] &= ~64;
        else data[rows.extraAt - shift] &= ~1;
        at = copy(data, at, src, end + 4, rows.at);
      } else {
        at = copy(data, at, src, rows.start, rows.at);
      }
    }
    starts[rows.count] = at;
    check(rows.at === src.length);
    return {
      seq,
      sum: frameChecksum(rows.v),
      data,
      view: view(data),
      enemies: rows.enemies,
      shotsAt: rows.shotsAt,
      metadata,
      ids,
      starts,
      positions,
      angles,
    };
  } catch {
    return null;
  }
}

// 0xxxxxxx update one row: body patch/replace (2 bits), yaw (2), X/Z (3).
// 10xxxxxx copy 1..64 unchanged rows, 110xxxxx skip 1..32 deleted rows.
// 111xxxxx literal bytes. 31 extends the length as an unsigned varint.
const METADATA = 31, // reserved yaw and position combination
  COPY = 128,
  SKIP = 192,
  LITERAL = 224,
  PATCH = 32,
  REPLACE = 64,
  REPEAT = 96;

// Timed abilities often transition in groups. A row may patch the preceding
// updated body of its own type instead of repeating identical timers and flags.
// These scratch slots only refer to earlier bytes of this very packet.
const priorAt = new Uint32Array(16);
const priorSize = new Uint32Array(16);
function differences(
  src: Uint8Array,
  start: number,
  old: Uint8Array,
  prev: number,
  n: number,
  angle: number,
) {
  let mask = 0;
  for (let j = 0; j < n; j++) {
    if (start + j === angle) {
      j++;
      continue;
    }
    if (src[start + j] !== old[prev + j]) mask |= 1 << j;
  }
  return mask;
}
function patchSize(mask: number) {
  let bytes = mask < 128 ? 1 : mask < 16384 ? 2 : mask < 2097152 ? 3 : 4;
  while (mask) {
    bytes++;
    mask &= mask - 1;
  }
  return bytes;
}

function copy(out: Uint8Array, at: number, src: Uint8Array, start: number, end: number) {
  const n = end - start;
  if (n > 32) out.set(src.subarray(start, end), at);
  else for (let j = 0; j < n; j++) out[at + j] = src[start + j];
  return at + n;
}

class Writer {
  readonly data = new Uint8Array(MAX_SNAPSHOT_BYTES);
  readonly v = view(this.data);
  at = HEADER;
  uint(n: number) {
    while (n >= 128) {
      this.data[this.at++] = n | 128;
      n >>>= 7;
    }
    this.data[this.at++] = n;
  }
  literal(src: Uint8Array, start: number, end: number) {
    const n = end - start;
    if (!n) return;
    this.data[this.at++] = LITERAL | Math.min(n - 1, 31);
    if (n >= 32) this.uint(n);
    this.at = copy(this.data, this.at, src, start, end);
  }
  header(src: Uint8Array, rows: Rows, base: DeltaBase) {
    let pending = 0;
    for (let i = GFS_HEADER; i + 7 <= rows.at; i++) {
      const start = base.metadata[metadataSlot(rows.v, i)];
      if (!start || base.view.getUint32(start) !== rows.v.getUint32(i)) continue;
      const max = Math.min(rows.at - i, base.starts[0] - start);
      let n = 4;
      while (n < max && src[i + n] === base.data[start + n]) n++;
      if (n < 7) continue;
      this.literal(src, pending, i);
      this.data[this.at++] = METADATA;
      this.uint(start);
      this.uint(n);
      pending = i + n;
      i = pending - 1;
    }
    this.literal(src, pending, rows.at);
  }
  skip(n: number) {
    while (n > 0) {
      const k = Math.min(32, n);
      this.data[this.at++] = SKIP | (k - 1);
      n -= k;
    }
  }
}
let scratch: Writer | undefined;

/** Emit a lossless independent packet, or null for a regular uncompressed send. */
export function encodeDelta(base: DeltaBase, frame: Bytes): ArrayBuffer | null {
  try {
    if (frame.byteLength > MAX_SNAPSHOT_BYTES || frame.byteLength <= HEADER) return null;
    const src = bytes(frame),
      row = new Rows(src);
    if (!row.count) return null;
    const out = (scratch ??= new Writer());
    out.at = HEADER;
    out.header(src, row, base);
    priorSize.fill(0);
    const data = out.data,
      ref = base.data,
      v = row.v,
      old = base.view;
    let cursor = 0,
      match = 0,
      pending = row.at,
      run = -1;
    let limit = base.enemies;
    for (let i = 0; i < row.count; i++) {
      row.next(i);
      if (i === row.enemies) {
        match = base.enemies;
        limit = base.shotsAt;
      }
      if (i === row.shotsAt) {
        match = base.shotsAt;
        limit = base.ids.length;
      }
      while (match < limit && base.ids[match] < row.id) match++;
      if (match >= limit || base.ids[match] !== row.id) continue;
      const start = base.starts[match],
        pos = base.positions[match];
      // A deletion changes the next record's relative ID. Send that row
      // literally and resynchronise at the following unchanged identifier.
      if (row.pos - row.start !== pos - start) continue;
      let sameId = true;
      for (let j = 0; j < pos - start; j++)
        if (src[row.start + j] !== ref[start + j]) {
          sameId = false;
          break;
        }
      if (!sameId) continue;
      if (pending !== row.start) {
        out.literal(src, pending, row.start);
        run = -1;
      }
      if (cursor !== match) {
        out.skip(match - cursor);
        run = -1;
      }
      if (out.at >= src.length) return null;
      cursor = match + 1;
      pending = row.at;
      const dx = v.getInt16(row.pos) - old.getInt16(pos);
      const dz = v.getInt16(row.pos + 2) - old.getInt16(pos + 2);
      let cmd =
        dx === 0 && dz === 0
          ? 0
          : dx >= -8 && dx < 8 && dz >= -8 && dz < 8
            ? 1
            : dx >= -128 && dx < 128 && dz >= -128 && dz < 128
              ? 2
              : dx >= -2048 && dx < 2048 && dz >= -2048 && dz < 2048
                ? 3
                : 4;
      const body = row.pos + 4,
        oldBody = pos + 4;
      const n = row.at - body,
        prevAngle = base.angles[match];
      let mask = 0,
        yaw = 0;
      const angleFits =
        (row.angle ? row.angle - body : -1) === (prevAngle ? prevAngle - oldBody : -1);
      const slot = ref[oldBody] & 15;
      if (n !== base.starts[cursor] - oldBody || n > 28 || !angleFits) {
        cmd |= REPLACE;
      } else {
        mask = differences(src, body, ref, oldBody, n, row.angle);
        if (mask) cmd |= PATCH;
      }
      if (
        cmd >= PATCH &&
        i < row.enemies &&
        angleFits &&
        n > 4 &&
        n <= 28 &&
        priorSize[slot] === n
      ) {
        const alternate = differences(src, body, src, priorAt[slot], n, row.angle);
        if (patchSize(alternate) < (cmd >= REPLACE ? n - 1 : patchSize(mask))) {
          cmd |= REPEAT;
          mask = alternate;
        }
      }
      if (row.angle && (cmd & REPEAT) !== REPLACE) {
        yaw = v.getInt16(row.angle) - old.getInt16(prevAngle);
        if (yaw) cmd |= yaw >= -128 && yaw < 128 ? 8 : 16;
      }
      if (cmd === 0) {
        if (run >= 0 && data[run] < SKIP - 1) data[run]++;
        else {
          run = out.at++;
          data[run] = COPY;
        }
        continue;
      }
      run = -1;
      if (i < row.enemies) {
        priorAt[slot] = body;
        priorSize[slot] = n;
      }
      data[out.at++] = cmd;
      switch (cmd & 7) {
        case 1:
          data[out.at++] = (dx << 4) | (dz & 15);
          break;
        case 2:
          data[out.at++] = dx;
          data[out.at++] = dz;
          break;
        case 3:
          data[out.at++] = dx >> 4;
          data[out.at++] = (dx << 4) | ((dz >> 8) & 15);
          data[out.at++] = dz;
          break;
        case 4:
          out.v.setUint32(out.at, v.getUint32(row.pos));
          out.at += 4;
          break;
      }
      if (cmd & 8) data[out.at++] = yaw;
      if (cmd & 16) {
        out.v.setUint16(out.at, v.getUint16(row.angle));
        out.at += 2;
      }
      if ((cmd & REPEAT) === REPLACE) {
        out.uint(n);
        out.at = copy(data, out.at, src, body, row.at);
      } else if (cmd & PATCH) {
        out.uint(mask);
        while (mask) {
          const bit = 31 - Math.clz32(mask & -mask);
          data[out.at++] = src[body + bit];
          mask &= mask - 1;
        }
      }
    }
    check(row.at === src.length);
    // Finish with any new entities in one span.
    out.literal(src, pending, src.length);
    if (out.at >= src.length) return null;
    out.v.setUint32(0, MAGIC);
    out.v.setUint32(4, base.seq);
    out.v.setUint32(8, base.sum);
    out.v.setUint32(12, src.length);
    out.v.setUint32(16, frameChecksum(v));
    return data.buffer.slice(0, out.at);
  } catch {
    return null;
  }
}

export function deltaBaseSeq(packet: Bytes): number | null {
  try {
    const v = view(bytes(packet));
    return v.byteLength >= HEADER && v.getUint32(0) === MAGIC ? v.getUint32(4) || null : null;
  } catch {
    return null;
  }
}

/** Restore bytes only. The caller still validates and applies the normal GFS frame. */
export function decodeDelta(base: DeltaBase, packet: Bytes): ArrayBuffer | null {
  try {
    if (packet.byteLength > MAX_SNAPSHOT_BYTES || deltaBaseSeq(packet) !== base.seq) return null;
    const src = bytes(packet),
      input = new Cursor(src, HEADER),
      v = input.v;
    const size = v.getUint32(12);
    check(v.getUint32(8) === base.sum && size > src.length && size <= MAX_SNAPSHOT_BYTES);
    const data = new Uint8Array(size),
      out = view(data);
    priorSize.fill(0);
    let cursor = 0,
      at = 0;
    while (input.at < src.length) {
      const cmd = src[input.at++];
      if (cmd === METADATA) {
        const start = input.uint(),
          n = input.uint();
        check(start >= GFS_HEADER && n >= 7 && start + n <= base.starts[0] && at + n <= size);
        at = copy(data, at, base.data, start, start + n);
        continue;
      }
      if (cmd >= LITERAL) {
        const n = cmd === 255 ? input.uint() : (cmd & 31) + 1;
        check(n > 0 && input.at + n <= src.length && at + n <= size);
        at = copy(data, at, src, input.at, input.at + n);
        input.at += n;
        continue;
      }
      if (cmd >= SKIP) {
        cursor += (cmd & 31) + 1;
        check(cursor <= base.ids.length);
        continue;
      }
      const start = base.starts[cursor];
      if (cmd >= COPY) {
        cursor += (cmd & 63) + 1;
        check(cursor <= base.ids.length && at + base.starts[cursor] - start <= size);
        at = copy(data, at, base.data, start, base.starts[cursor]);
        continue;
      }
      check(cursor < base.ids.length && (cmd & 7) <= 4 && (cmd & 24) !== 24);
      const pos = base.positions[cursor],
        angle = base.angles[cursor];
      const end = base.starts[++cursor];
      const x = at + pos - start,
        body = x + 4;
      const replace = (cmd & REPEAT) === REPLACE,
        repeat = (cmd & REPEAT) === REPEAT;
      const slot = base.data[pos + 4] & 15;
      check((cmd & REPLACE ? body : at + end - start) <= size);
      at = copy(data, at, base.data, start, cmd & REPLACE ? pos + 4 : end);
      if (repeat) {
        const n = priorSize[slot];
        check(cursor <= base.enemies && n > 4 && n <= 28 && at + n <= size);
        at = copy(data, at, data, priorAt[slot], priorAt[slot] + n);
        if (angle) {
          const a = x + angle - pos;
          check(a + 2 <= at);
          out.setUint16(a, base.view.getUint16(angle));
        }
      }
      let dx = 0,
        dz = 0;
      switch (cmd & 7) {
        case 1: {
          const b = v.getInt8(input.at++);
          dx = b >> 4;
          dz = (b << 28) >> 28;
          break;
        }
        case 2:
          dx = v.getInt8(input.at++);
          dz = v.getInt8(input.at++);
          break;
        case 3:
          dx = v.getInt16(input.at) >> 4;
          dz = (v.getUint16(input.at + 1) << 20) >> 20;
          input.at += 3;
          break;
        case 4:
          out.setUint32(x, v.getUint32(input.at));
          input.at += 4;
          break;
      }
      if (dx) out.setInt16(x, out.getInt16(x) + dx);
      if (dz) out.setInt16(x + 2, out.getInt16(x + 2) + dz);
      if (cmd & 24) {
        check(angle > 0 && !replace);
        const a = x + angle - pos;
        if (cmd & 8) out.setInt16(a, out.getInt16(a) + v.getInt8(input.at++));
        else {
          out.setUint16(a, v.getUint16(input.at));
          input.at += 2;
        }
      }
      if (replace) {
        const n = input.uint();
        check(n > 0 && input.at + n <= src.length && at + n <= size);
        at = copy(data, at, src, input.at, input.at + n);
        input.at += n;
      } else if (cmd & PATCH) {
        let mask = input.uint();
        check((mask !== 0 || repeat) && 32 - Math.clz32(mask) <= at - body);
        while (mask) {
          const bit = 31 - Math.clz32(mask & -mask);
          data[body + bit] = v.getUint8(input.at++);
          mask &= mask - 1;
        }
      }
      if (cursor <= base.enemies) {
        priorAt[slot] = body;
        priorSize[slot] = at - body;
      }
    }
    check(
      at === size &&
        out.getUint32(0) === GFS &&
        out.getUint32(4) === size &&
        frameChecksum(out) === v.getUint32(16),
    );
    return data.buffer;
  } catch {
    return null;
  }
}
