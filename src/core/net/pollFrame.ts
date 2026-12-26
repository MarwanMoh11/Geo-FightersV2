import { MAX_POLL_FRAME_CHARS, MAX_SNAPSHOT_BYTES } from '../../../shared/protocol.js';

// Polling already pays for Base64. Carry the bytes alongside the event
// metadata so each frame needs just one HTTP request per hop. Use the
// browser's native byte conversion where available and support older phones.
type ByteEncoder = Uint8Array & { toBase64?: () => string };
type ByteDecoder = Uint8ArrayConstructor & {
  fromBase64?: (text: string, options: { lastChunkHandling: 'strict' }) => Uint8Array<ArrayBuffer>;
};
export function encodePollFrame(frame: ArrayBuffer) {
  if (!frame.byteLength || frame.byteLength > MAX_SNAPSHOT_BYTES)
    throw new RangeError('Invalid polling snapshot size');
  const bytes: ByteEncoder = new Uint8Array(frame);
  if (bytes.toBase64) return bytes.toBase64();
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

export function decodePollFrame(text: string): ArrayBuffer | undefined {
  if (!text.length || text.length > MAX_POLL_FRAME_CHARS || text.length % 4) return;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return;
  try {
    const decoder = Uint8Array as ByteDecoder;
    if (decoder.fromBase64) {
      const bytes = decoder.fromBase64(text, { lastChunkHandling: 'strict' });
      return bytes.byteLength <= MAX_SNAPSHOT_BYTES ? bytes.buffer : undefined;
    }
    const binary = atob(text);
    if (binary.length > MAX_SNAPSHOT_BYTES) return;
    // Some decoders tolerate non-zero padding bits in the final group.
    const tail = binary.length % 3;
    if (tail && btoa(binary.slice(-tail)) !== text.slice(-4)) return;
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  } catch {
    return;
  }
}
