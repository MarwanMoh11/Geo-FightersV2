import { nearbySite, type Site } from './eventSites';

export const UPLINK_RADIUS = 3.65;
export const UPLINK_SECONDS = 24;
const CHANNEL_SECONDS = 5;
const FIRST = 35;
const INTERVAL = 120;

export interface Uplink extends Site {
  until: number;
  progress: number;
  occupied: number;
}
export interface UplinkState {
  cycle: number;
  secured: number;
  target?: Uplink;
}
export const freshUplink = (): UplinkState => ({ cycle: 0, secured: 0 });

/** Staying near the receiver is a risk. Splitting up keeps the horde moving,
 * but extra fighters inside the ring can finish a capture in half the time. */
export function deployUplink(state: UplinkState, time: number, origin: Site, bearing?: number) {
  if (state.target || time < FIRST + state.cycle * INTERVAL) return;
  state.cycle = Math.floor((time - FIRST) / INTERVAL) + 1;
  const due = FIRST + (state.cycle - 1) * INTERVAL;
  if (time >= due + UPLINK_SECONDS) return;
  state.target = {
    ...nearbySite(origin, UPLINK_RADIUS + 0.65, bearing),
    until: due + UPLINK_SECONDS,
    progress: 0,
    occupied: 0,
  };
}

export function tickUplink(state: UplinkState, time: number, dt: number, count: number) {
  const target = state.target;
  if (!target) return;
  if (time >= target.until) {
    state.target = undefined;
    return 'expired';
  }
  target.occupied = count;
  const speed = count > 0 ? Math.min(2, 1 + (count - 1) * 0.5) : -0.35;
  target.progress = Math.max(0, target.progress + (speed * dt) / CHANNEL_SECONDS);
  if (target.progress >= 1 - 1e-8) {
    state.secured++;
    state.target = undefined;
    return 'captured';
  }
}
