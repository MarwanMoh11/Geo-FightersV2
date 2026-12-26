// Both deployed endpoints import these values. A legacy room can still run
// while a new browser bundle rolls out, but never mix protocols in one run.
export const PROTOCOL_VERSION = 2;
export const MAX_PLAYERS = 4;
export const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_PATTERN = /^[A-HJ-NP-Z2-9]{4}$/;
export const REJOIN_MS = 90_000;
export const MAX_SNAPSHOT_BYTES = 512 * 1024;
// Engine.IO encodes binary as Base64 for HTTP polling, even without the
// single-packet optimization. Keep the decoded limit identical on all paths.
export const MAX_POLL_FRAME_CHARS = Math.ceil(MAX_SNAPSHOT_BYTES / 3) * 4;
export const MAX_INPUT_BYTES = 8192;
export const MAX_EVENT_BYTES = 16 * 1024;
export const MAX_SIGNAL_BYTES = 32 * 1024;
export const CHARACTER_IDS = ['cypher', 'lash', 'rail', 'nova', 'byte', 'ghost', 'titan', 'flux'];
export const GAME_EVENTS = [
  'game-over',
  'victory',
  'chest-toast',
  'player-down',
  'player-revived',
  'breach-nodes',
  'anomaly-spawn',
  'squad-ping',
  'overload-fx',
  'run-event',
];
export const DIRECT_EVENTS = [
  'breach-granted',
  'breach-denied',
  'pickup-collect',
  'credits',
  'chest-opened',
  'player-hit',
  'overload',
  'xp-grant',
  'position-correction',
  'reward',
];
export const CLIENT_REQUESTS = ['breach-claim', 'breach-resolve', 'squad-ping', 'overload'];

/** Limits per second, with one extra second of burst allowance. */
export const RATE_LIMITS = {
  'host-create-room': 1,
  'client-join-room': 2,
  'resume-room': 2,
  'lobby-set': 10,
  'start-game': 3,
  'return-lobby': 1,
  'release-reservation': 3,
  'leave-room': 2,
  'host-update': 45,
  'client-update': 70,
  'host-checkpoint': 3,
  'shoot-event': 90,
  'sync-game-event': 30,
  'direct-event': 120,
  'client-request': 12,
  'rtc-signal': 75,
  'seat-live': 5,
  'net-ping': 3,
};
