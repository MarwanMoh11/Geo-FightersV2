import { deflateSync, inflateSync } from 'fflate';
import { frameChecksum } from './frameChecksum';

// Transport wrapper only. The checkpoint and delta codecs never depend on it.
const MAGIC = 0x47465a01; // GFZ v1
const HEADER = 12;
const MIN_BYTES = 1536;
const MAX_BYTES = 128 * 1024;
type Packet = ArrayBuffer | ArrayBufferView;

/** One compression per distinct payload per tick. Most peers share a base.
 * Keep tiny and unusual frames on the ordinary transport path, and back off
 * on a slow host so extra CPU work never competes with every render tick. */
export class FramePacker {
  private cache = new Map<ArrayBuffer, ArrayBuffer>();
  private retryAt = 0;

  clear() {
    this.cache.clear();
    this.retryAt = 0;
  }
  beginFrame() {
    this.cache.clear();
  }
  pack(frame: ArrayBuffer): ArrayBuffer {
    if (frame.byteLength < MIN_BYTES || frame.byteLength > MAX_BYTES) return frame;
    const prior = this.cache.get(frame);
    if (prior) return prior;
    const now = performance.now();
    if (now < this.retryAt) return frame;
    const block = deflateSync(new Uint8Array(frame), { level: 1, mem: 3 });
    if (performance.now() - now > 2.5) this.retryAt = now + 250;
    let result = frame;
    if (block.length + HEADER < frame.byteLength * 0.94) {
      result = new ArrayBuffer(HEADER + block.length);
      const v = new DataView(result);
      v.setUint32(0, MAGIC);
      v.setUint32(4, frame.byteLength);
      v.setUint32(8, frameChecksum(new DataView(frame)));
      new Uint8Array(result, HEADER).set(block);
    }
    this.cache.set(frame, result);
    return result;
  }
}

/** Decompress into a fixed-size buffer. One sentinel byte distinguishes a
 * packet whose declared output was too short from a legitimate exact fit.
 * The caller still validates the ordinary snapshot or its independent delta. */
export function unpackFrame(packet: Packet): Packet | null {
  if (packet.byteLength < 4) return null;
  const view = ArrayBuffer.isView(packet)
    ? new DataView(packet.buffer, packet.byteOffset, packet.byteLength)
    : new DataView(packet);
  if (view.getUint32(0) !== MAGIC) return packet;
  if (view.byteLength <= HEADER || view.byteLength >= MAX_BYTES) return null;
  const size = view.getUint32(4);
  if (size < MIN_BYTES || size > MAX_BYTES || size <= packet.byteLength) return null;
  try {
    const data = new Uint8Array(view.buffer, view.byteOffset + HEADER, view.byteLength - HEADER);
    const out = inflateSync(data, { out: new Uint8Array(size + 1) });
    if (out.byteLength !== size) return null;
    const restored = new DataView(out.buffer, out.byteOffset, size);
    if (restored.getUint32(0) === MAGIC || frameChecksum(restored) !== view.getUint32(8))
      return null;
    return out;
  } catch {
    return null;
  }
}
