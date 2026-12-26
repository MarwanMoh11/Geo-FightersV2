// Cheap corruption detection, including a mismatched base after reconnect.
// The network protocol separately owns epoch and sequence checks.
export function frameChecksum(v: DataView) {
  let h = 0x811c9dc5,
    i = 0;
  for (; i + 4 <= v.byteLength; i += 4) h = Math.imul(h ^ v.getUint32(i), 0x01000193);
  for (; i < v.byteLength; i++) h = Math.imul(h ^ v.getUint8(i), 0x01000193);
  return h >>> 0;
}
