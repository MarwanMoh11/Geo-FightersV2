import { Vector3 } from 'three';
import { world, type Entity } from '../core/world';
import { CombatGrid } from './combatGrid';
import { placeField, type FieldKind } from './weaponFields';

const guidedGrid = new CombatGrid();
const direction = new Vector3();
const targets: Entity[] = [];
const marked: Entity[] = [];
const sectorHits = new Float32Array(12);
const swarmOffset = new Vector3();
const TAU = Math.PI * 2;

let cachedGrid = false;

/** A single scan serves every weapon firing on this tick. In particular,
 * magnetic rounds share the same steering grid on a guidance tick. */
export function gatherWeaponTargets(needed: boolean, guide: boolean) {
  marked.length = targets.length = 0;
  if (!needed && !guide) return;
  for (const e of world.with('isEnemy', 'health')) {
    if (!e.isICE && !e.phased && (e.health?.current ?? 0) > 0) targets.push(e);
  }
  if (guide) {
    guidedGrid.rebuild(targets);
    cachedGrid = true;
  }
}

export function resetWeaponTargets() {
  targets.length = marked.length = 0;
  if (cachedGrid) guidedGrid.rebuild(targets);
  cachedGrid = false;
}

export function hasStrikeTarget() {
  return targets.length > 0;
}
export function inPulseRange(owner: Entity, radius: number, canHitBoss: boolean) {
  for (const e of targets) {
    if (e.isBoss && !canHitBoss) continue;
    const dx = e.position.x - owner.position.x,
      dz = e.position.z - owner.position.z;
    if (dx * dx + dz * dz <= radius * radius) return true;
  }
  return false;
}
export function nearestAim(owner: Entity) {
  let best: Entity | undefined;
  let score = Infinity;
  for (const e of targets) {
    const d = e.position.distanceToSquared(owner.position);
    if (d < score) {
      best = e;
      score = d;
    }
  }
  return best?.position ?? owner.aimTarget!;
}

/** Prefer nearby threats. Space successive marks apart unless only a
 * single group remains, then stagger the hits on that group. */
export function callStrikes(
  owner: Entity,
  kind: FieldKind,
  count: number,
  damage: number,
  radius: number,
) {
  marked.length = 0;
  for (let i = 0; i < count; i++) {
    let best: Entity | undefined,
      score = Infinity;
    for (const e of targets) {
      const d = e.position.distanceToSquared(owner.position);
      let value = d;
      for (const other of marked) {
        if (e === other) value += 6400;
        else if (e.position.distanceToSquared(other.position) < radius * radius * 1.7) value += 700;
      }
      if (value < score) {
        best = e;
        score = value;
      }
    }
    if (!best) break;
    marked.push(best);
    const delay = 0.27 + 0.055 * i;
    const lead = Math.min(delay * 0.78, 0.24);
    const x = best.position.x + Math.max(-1.4, Math.min(1.4, best.velocity.x * lead));
    const z = best.position.z + Math.max(-1.4, Math.min(1.4, best.velocity.z * lead));
    placeField(kind, x, z, radius, damage, owner.connectionId, delay);
  }
}

/** A moving drone swarm leans towards the busiest of twelve nearby sectors.
 * Fixed buckets avoid comparing every pair of enemies in a dense wave. */
export function swarmCenter(owner: Entity) {
  sectorHits.fill(0);
  let best = -1;
  for (const e of targets) {
    const dx = e.position.x - owner.position.x,
      dz = e.position.z - owner.position.z;
    const distance = dx * dx + dz * dz;
    if (distance > 18 * 18) continue;
    const index = Math.round((Math.atan2(dz, dx) / TAU + 1) * 12) % 12;
    sectorHits[index] += e.isBoss ? 6 : 1;
    if (best === -1 || sectorHits[index] > sectorHits[best]) best = index;
  }
  if (best === -1) return swarmOffset.set(0, 0, 0);
  return swarmOffset.set(3.8 * Math.cos((best * TAU) / 12), 0, 3.8 * Math.sin((best * TAU) / 12));
}

export function volleyAngle(index: number, count: number, spread: number) {
  if (count === 1) return 0;
  if (spread >= TAU - 0.001) return (index / count) * TAU;
  return (index / (count - 1) - 0.5) * (spread || 0.1);
}
export function surgeDamage(
  weaponId: string | undefined,
  damage: number,
  curse: number,
  enemies: number,
) {
  if (weaponId === 'overclock_engine')
    return Math.round(damage * (1 + Math.min(2, Math.max(0, curse - 1))));
  if (weaponId === 'runaway_singularity')
    return Math.round(damage * (1 + Math.min(1.5, Math.sqrt(enemies) * 0.04)));
  return damage;
}

function orient(b: Entity) {
  if (b.transform) b.transform.rotation.y = Math.atan2(b.velocity.x, b.velocity.z);
}

/** A return can start at range, on a wall or on spending the outward
 * pierce budget. The return leg gets one clean hit list. */
export function turnBack(b: Entity) {
  const m = b.projectile;
  if (!m?.returnPierce || m.returning || !b.maxLife) return false;
  const owner = b.ownerId !== undefined ? world.get(b.ownerId) : undefined;
  if (!owner) return false;
  m.returning = true;
  m.hitList.length = 0;
  m.pierce = m.returnPierce;
  b.lifeTimer = Math.min(b.prevShotLife ?? b.lifeTimer ?? 0, b.maxLife * 0.5);
  const speed = b.velocity.length() * 1.24;
  b.velocity.subVectors(owner.position, b.position).setY(0).normalize().multiplyScalar(speed);
  orient(b);
  return true;
}

function home(b: Entity, dt: number) {
  const m = b.projectile!;
  if ((m.guideTime ?? 0) > 0) {
    m.guideTime! -= dt;
    return;
  }
  m.guideTime = 0.055;
  let target: Entity | undefined;
  let score = Infinity;
  for (const e of guidedGrid.near(b.position.x, b.position.z, 10)) {
    if (m.hitList.includes(e.id!)) continue;
    const dx = e.position.x - b.position.x,
      dz = e.position.z - b.position.z;
    if (dx * b.velocity.x + dz * b.velocity.z <= 0) continue;
    const d = dx * dx + dz * dz;
    if (d < score) {
      target = e;
      score = d;
    }
  }
  if (!target) return;
  const speed = b.velocity.length();
  direction.subVectors(target.position, b.position).setY(0).normalize().multiplyScalar(speed);
  b.velocity.lerp(direction, 0.64).setLength(speed);
  orient(b);
}

export function advanceFlight(b: Entity, dt: number) {
  const m = b.projectile!;
  const age = b.lifeTimer ?? 0;
  if (m.returnPierce) {
    if (!m.returning && age >= (b.maxLife ?? 0) * 0.5) turnBack(b);
    if (!m.returning) return;
    const owner = b.ownerId !== undefined ? world.get(b.ownerId) : undefined;
    if (!owner) return;
    const speed = b.velocity.length();
    direction.subVectors(owner.position, b.position).setY(0);
    if (direction.lengthSq() < (speed * dt + 0.35) ** 2) {
      b.lifeTimer = b.maxLife;
      b.velocity.set(0, 0, 0);
    } else {
      b.velocity.copy(direction).setLength(speed);
      orient(b);
    }
    return;
  }
  if (b.weaponId === 'magnetic_railstorm') {
    home(b, dt);
    return;
  }
  if (b.weaponId === 'shard_mines' || b.weaponId === 'fission_lattice') {
    if (age >= 0.57) b.velocity.set(0, 0, 0);
    return;
  }
  if (m.rotorAngle === undefined || dt <= 0) return;
  const owner = b.ownerId !== undefined ? world.get(b.ownerId) : undefined;
  if (!owner) return;
  const storm = b.weaponId === 'cyclone_core';
  const t = age + dt;
  const a = m.rotorAngle + t * (storm ? 5.4 : 3.35);
  const radius = 0.5 + (storm ? 6.5 : 17) * (1 - Math.exp(-t * (storm ? 4 : 1.05)));
  b.velocity
    .set(
      owner.position.x + radius * Math.sin(a) - b.position.x,
      0,
      owner.position.z + radius * Math.cos(a) - b.position.z,
    )
    .multiplyScalar(1 / dt);
  if (storm && Math.floor(age * 2) !== Math.floor(t * 2)) m.hitList.length = 0;
  orient(b);
}
