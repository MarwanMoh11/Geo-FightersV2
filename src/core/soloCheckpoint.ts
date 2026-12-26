/** Local-only save slot. Use the same bounded arena format as a host handoff.
 * The prefix is deliberately outside the profile and portal cloud namespace. */
import type { ArenaSnapshot } from './net/arena';
import { frameChecksum } from './net/frameChecksum';
import { FramePacker, unpackFrame } from './net/packedFrame';
import { decodeSnapshot, encodeSnapshot, MAX_SNAPSHOT_BYTES } from './net/snapshot';
import { CORRUPTION_MAX } from './corruption';
import { isRecord } from './storage';
import type { ArenaId } from './LevelData';

export const SOLO_KEY = 'geofighters_solo_v1';
export interface SoloExtras {
  arena: ArenaId;
  corruption: number;
  savedAt: number;
  endless: boolean;
  secondChanceUsed: boolean;
  rerolls: number;
  skips: number;
  banishes: number;
  banned: string[];
  uplinks: number;
  unlocks: string[];
}
export type SavedArena = ArenaSnapshot & { solo: SoloExtras };

const MAX_CHARS = 4 * Math.ceil(MAX_SNAPSHOT_BYTES / 3) + 128;
const ids = (list: unknown) =>
  Array.isArray(list) &&
  list.length <= 128 &&
  list.every((id) => typeof id === 'string' && /^[a-z0-9_-]{1,64}$/i.test(id));
const count = (v: unknown, max = 1e6) =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;

function validExtras(v: unknown): v is SoloExtras {
  return (
    isRecord(v) &&
    (v.arena === 'pit' || v.arena === 'data_core') &&
    count(v.corruption, CORRUPTION_MAX) &&
    count(v.savedAt, 8640000000000000) &&
    typeof v.endless === 'boolean' &&
    typeof v.secondChanceUsed === 'boolean' &&
    count(v.rerolls) &&
    count(v.skips) &&
    count(v.banishes) &&
    count(v.uplinks) &&
    ids(v.banned) &&
    ids(v.unlocks)
  );
}

export function encodeSolo(arena: SavedArena, owner: string) {
  const full = encodeSnapshot(arena);
  const packet = new FramePacker().pack(full);
  const bytes = new Uint8Array(packet);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return owner + '.' + frameChecksum(new DataView(full)).toString(16) + '.' + btoa(binary);
}

export function decodeSolo(raw: string | null): SavedArena | null {
  if (!raw || raw.length > MAX_CHARS) return null;
  try {
    const [owner, sum, body, extra] = raw.split('.');
    if (extra !== undefined || !owner || owner.length > 64 || !body || !/^[\da-f]{1,8}$/.test(sum))
      return null;
    const binary = atob(body);
    const packet = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) packet[i] = binary.charCodeAt(i);
    const full = unpackFrame(packet);
    if (!full) return null;
    const view = ArrayBuffer.isView(full)
      ? new DataView(full.buffer, full.byteOffset, full.byteLength)
      : new DataView(full);
    if (frameChecksum(view).toString(16) !== sum) return null;
    const state = decodeSnapshot(full);
    if (
      !state ||
      !validExtras(state.solo) ||
      state.players.length !== 1 ||
      state.launch ||
      (!state.solo.endless && state.gameTime >= 600) ||
      state.gameTime > 1e8
    )
      return null;
    const p = state.players[0];
    if (
      p.c !== 'local' ||
      p.h <= 0 ||
      p.h > p.m ||
      p.d ||
      p.away ||
      p.dv ||
      p.terminal ||
      p.cache ||
      !p.build
    )
      return null;
    return state as SavedArena;
  } catch {
    return null;
  }
}
