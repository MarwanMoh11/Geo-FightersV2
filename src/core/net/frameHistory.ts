import { makeDeltaBase, encodeDelta, decodeDelta, deltaBaseSeq, type DeltaBase } from './delta';
import type { HostSnapshot } from './snapshot';

const MIN_BYTES = 10000;
const HISTORY_LIMIT = 3;

/** One per browser, scoped to its current host and run. Full checkpoints
 * remain ordinary snapshots and are the only frames a guest acknowledges. */
export class FrameHistory {
  private bases = new Map<number, DeltaBase>();
  acknowledged = 0;
  clear() {
    this.bases.clear();
    this.acknowledged = 0;
  }
  remember(state: HostSnapshot, frame: ArrayBuffer | ArrayBufferView) {
    const { seq } = state;
    if (frame.byteLength < MIN_BYTES) {
      this.clear();
      return;
    }
    const base = makeDeltaBase(seq, frame, state);
    if (!base) return;
    this.bases.set(seq, base);
    this.acknowledged = seq;
    if (this.bases.size > HISTORY_LIMIT) {
      const oldest = this.bases.keys().next().value;
      if (oldest !== undefined) this.bases.delete(oldest);
    }
  }
  forPeer(ack: number | undefined, frame: ArrayBuffer, cache: Map<number, ArrayBuffer>) {
    if (!ack || frame.byteLength < MIN_BYTES) return frame;
    const base = this.bases.get(ack);
    if (!base) return frame;
    const cached = cache.get(ack);
    if (cached) return cached;
    const delta = encodeDelta(base, frame);
    const payload = delta && delta.byteLength < frame.byteLength * 0.94 ? delta : frame;
    cache.set(ack, payload);
    return payload;
  }
  restore(packet: ArrayBuffer | ArrayBufferView) {
    const seq = deltaBaseSeq(packet);
    if (seq === null) return packet;
    const base = this.bases.get(seq);
    // A delayed packet may outlive its base. Never invalidate a newer ACK.
    if (!base) return null;
    const data = decodeDelta(base, packet);
    if (!data && this.acknowledged === seq) this.acknowledged = 0;
    return data;
  }
}
