import { getBlockingObstacles, getCurrentLevel } from '../core/LevelData';

export interface Site {
  x: number;
  z: number;
}
export const TRACK_HALF_WIDTH = 3;
export const TRAIN_HALF_LENGTH = 14;

/** Keep the entire interaction disk inside the playable deck and clear of walls. */
export function openSite(x: number, z: number, radius: number) {
  const level = getCurrentLevel();
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(z) ||
    Math.abs(x) + radius > level.mapWidth / 2 - 1 ||
    Math.abs(z) + radius > level.mapHeight / 2 - 1
  )
    return false;
  for (const obs of getBlockingObstacles()) {
    const dx = Math.max(0, Math.abs(obs.x - x) - obs.width / 2);
    const dz = Math.max(0, Math.abs(obs.z - z) - obs.depth / 2);
    if (dx * dx + dz * dz < radius * radius) return false;
  }
  return true;
}

/** Try all bearings before widening the search. The final fallback is a
 * deterministic grid so even a cornered player gets a reachable reward. */
export function nearbySite(
  from: Site,
  radius: number,
  bearing = Math.random() * Math.PI * 2,
  allowed?: (x: number, z: number) => boolean,
): Site {
  const usable = (x: number, z: number) => openSite(x, z, radius) && (!allowed || allowed(x, z));
  for (let step = 0; step < 40; step++) {
    const a = bearing + step * 2.399963229728653;
    const dist = 10 + (step % 6) + Math.floor(step / 16) * 3;
    const x = from.x + Math.cos(a) * dist,
      z = from.z + Math.sin(a) * dist;
    if (usable(x, z)) return { x, z };
  }
  for (let dist = 5; dist <= 26; dist++) {
    for (let side = 0; side < 64; side++) {
      const a = (side * Math.PI) / 32;
      const x = from.x + Math.cos(a) * dist,
        z = from.z + Math.sin(a) * dist;
      if (usable(x, z)) return { x, z };
    }
  }
  const level = getCurrentLevel();
  let best = Infinity,
    out = level.spawnPoint;
  for (let x = -level.mapWidth / 2 + radius; x < level.mapWidth / 2; x += radius * 2) {
    for (let z = -level.mapHeight / 2 + radius; z < level.mapHeight / 2; z += radius * 2) {
      const d = (x - from.x) ** 2 + (z - from.z) ** 2;
      if (d < best && usable(x, z)) {
        best = d;
        out = { x, z };
      }
    }
  }
  return out;
}

/** Keep all four corners on the deck. A leak needs room for pilots to
 * change course before touching its rim, including guests far from the host. */
export function fieldSite(
  from: Site,
  dx: number,
  dz: number,
  avoid?: readonly { position: Site }[],
) {
  const radius = 3 * Math.SQRT2;
  const safe = (x: number, z: number) =>
    !avoid || avoid.every(({ position: p }) => Math.abs(p.x - x) > 6 || Math.abs(p.z - z) > 6);
  const x = from.x + dx,
    z = from.z + dz;
  if (safe(x, z) && openSite(x, z, radius)) return { x, z };
  const candidate = nearbySite(from, radius, Math.atan2(dz, dx), safe);
  return safe(candidate.x, candidate.z) && openSite(candidate.x, candidate.z, radius)
    ? candidate
    : null;
}
