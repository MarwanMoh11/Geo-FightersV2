import { MAX_SNAPSHOT_BYTES } from '../../../shared/protocol.js';

// Small packets go straight onto SCTP. Split larger hordes below the more
// conservative implementations' message limits, not the IP MTU (SCTP owns it).
const FRAGMENT = 14 * 1024;
const HEADER = 12;
const MAGIC = 0x47464601;

export function splitFrame(frame: ArrayBuffer, seq: number): ArrayBuffer[] {
  if (frame.byteLength <= FRAGMENT) return [frame];
  if (frame.byteLength > MAX_SNAPSHOT_BYTES) throw new RangeError('Snapshot too large');
  const count = Math.ceil(frame.byteLength / FRAGMENT);
  const result: ArrayBuffer[] = [];
  for (let i = 0; i < count; i++) {
    const source = new Uint8Array(
      frame,
      i * FRAGMENT,
      Math.min(FRAGMENT, frame.byteLength - i * FRAGMENT),
    );
    const slice = new Uint8Array(HEADER + source.byteLength);
    const view = new DataView(slice.buffer);
    view.setUint32(0, MAGIC);
    view.setUint32(4, seq);
    view.setUint16(8, i);
    view.setUint16(10, count);
    slice.set(source, HEADER);
    result.push(slice.buffer);
  }
  return result;
}

interface PartialFrame {
  pieces: (Uint8Array | undefined)[];
  received: number;
  created: number;
}

/** One assembler per sender. Losing part of one update never stalls a later update. */
export class FrameAssembler {
  private pending = new Map<number, PartialFrame>();
  private completed = 0;

  receive(data: ArrayBuffer, now: number): ArrayBuffer | null {
    if (data.byteLength < 4) return null;
    const view = new DataView(data);
    if (view.getUint32(0) !== MAGIC) return data.byteLength <= MAX_SNAPSHOT_BYTES ? data : null;
    if (data.byteLength <= HEADER || data.byteLength > HEADER + FRAGMENT) return null;
    const seq = view.getUint32(4);
    const index = view.getUint16(8);
    const count = view.getUint16(10);
    if (
      seq <= this.completed ||
      index >= count ||
      count < 2 ||
      count > Math.ceil(MAX_SNAPSHOT_BYTES / FRAGMENT)
    )
      return null;
    const bytes = new Uint8Array(data, HEADER);
    if (index !== count - 1 && bytes.length !== FRAGMENT) return null;
    for (const [n, frame] of this.pending) {
      if (now - frame.created > 450 || n < seq - 3) this.pending.delete(n);
    }
    const partial = this.pending.get(seq) ?? {
      pieces: new Array(count),
      received: 0,
      created: now,
    };
    if (partial.pieces.length !== count || partial.pieces[index]) return null;
    if (!partial.received && this.pending.size >= 4) return null;
    partial.pieces[index] = bytes;
    partial.received++;
    this.pending.set(seq, partial);
    if (partial.received !== count) return null;
    this.pending.delete(seq);
    const length = (count - 1) * FRAGMENT + partial.pieces[count - 1]!.length;
    if (length > MAX_SNAPSHOT_BYTES) return null;
    const full = new Uint8Array(length);
    for (let i = 0; i < count; i++) full.set(partial.pieces[i]!, i * FRAGMENT);
    this.completed = seq;
    for (const n of this.pending.keys()) if (n <= seq) this.pending.delete(n);
    return full.buffer;
  }
}
