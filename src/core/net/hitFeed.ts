import type { Vector3 } from 'three';
import type { Entity } from '../world';

// One short cosmetic batch per recipient, carried in a live snapshot. A
// delayed or missing number must never hold up input or cause a second hit.
// Rows are x and z in tenths, rounded damage, and critical/area flags.
const STRIDE = 4;
const LIMIT = 6 * STRIDE;
const MAX_DAMAGE = 99999999;
const MAX_COORD = 3276;

export function addHit(
  pilot: Entity,
  position: Vector3,
  damage: number,
  area: boolean,
  critical: boolean,
) {
  if (pilot.away || !Number.isFinite(damage) || damage <= 0) return;
  const x = Math.round(position.x * 10);
  const z = Math.round(position.z * 10);
  if (!(Math.abs(x) <= MAX_COORD && Math.abs(z) <= MAX_COORD)) return;
  const rows = (pilot.netHits ??= []);
  const flags = (critical ? 1 : 0) | (area ? 2 : 0);
  const points = Math.min(MAX_DAMAGE, Math.max(1, Math.round(damage)));
  let weakest = 0;
  for (let i = 0; i < rows.length; i += STRIDE) {
    const dx = x - rows[i],
      dz = z - rows[i + 1];
    if (dx * dx + dz * dz <= 144) {
      rows[i + 2] = Math.min(MAX_DAMAGE, rows[i + 2] + points);
      rows[i + 3] |= flags;
      return;
    }
    if (rows[i + 2] < rows[weakest + 2]) weakest = i;
  }
  if (rows.length < LIMIT) rows.push(x, z, points, flags);
  else if (points > rows[weakest + 2]) {
    rows[weakest] = x;
    rows[weakest + 1] = z;
    rows[weakest + 2] = points;
    rows[weakest + 3] = flags;
  }
}

export function validHits(values: unknown): values is number[] {
  if (!Array.isArray(values) || values.length > LIMIT || values.length % STRIDE) return false;
  if (!values.every(Number.isInteger)) return false;
  for (let i = 0; i < values.length; i += STRIDE) {
    if (
      Math.abs(values[i]) > MAX_COORD ||
      Math.abs(values[i + 1]) > MAX_COORD ||
      values[i + 2] < 1 ||
      values[i + 2] > MAX_DAMAGE ||
      values[i + 3] < 0 ||
      values[i + 3] > 3
    )
      return false;
  }
  return true;
}

export function readHits(
  values: number[],
  show: (x: number, z: number, points: number, area: boolean, crit: boolean) => void,
) {
  for (let i = 0; i < values.length; i += STRIDE) {
    const flags = values[i + 3];
    show(values[i] / 10, values[i + 1] / 10, values[i + 2], !!(flags & 2), !!(flags & 1));
  }
}
