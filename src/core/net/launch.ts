/** No pilot should lose time, shield or upgrade choices to a slow loader.
 * Only the host decides when to start. The last displayed second travels in
 * checkpoints so a promoted player cannot restart the whole wait. */
export const LAUNCH_LIMIT = 20;
export interface Launch {
  ready: number;
  total: number;
  seconds: number;
}

export function waitingForSquad(ready: number, total: number, seconds: number): Launch | null {
  if (ready >= total || seconds <= 0) return null;
  return { ready, total, seconds: Math.min(LAUNCH_LIMIT, Math.ceil(seconds)) };
}

export function sameLaunch(a: Launch | null, b: Launch | null) {
  return a?.seconds === b?.seconds && a?.ready === b?.ready && a?.total === b?.total;
}

export function validLaunch(value: Launch, count: number) {
  return (
    !!value &&
    Number.isInteger(value.total) &&
    value.total > 0 &&
    value.total <= count &&
    Number.isInteger(value.ready) &&
    value.ready >= 0 &&
    value.ready < value.total &&
    Number.isInteger(value.seconds) &&
    value.seconds >= 1 &&
    value.seconds <= LAUNCH_LIMIT
  );
}
