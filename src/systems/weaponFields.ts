import { Vector3 } from 'three';
import type { Entity } from '../core/world';

/** A field is a delayed or sustained attack at a fixed world position.
 * The host advances damage. Clients animate the same clock and can adopt
 * the last delivered state on promotion without replaying an impact. */
export const FIELD_KINDS = [
  'orbital_kill_ping',
  'saturation_strike',
  'memory_leak',
  'heap_overflow',
  'cryo_foam_disperser',
  'thermal_collapse',
  'event_horizon',
  'fission_lattice',
  'caustic_pool',
  'shatter',
  'neural_cascade',
] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];
export type DeathMark = { owner?: string; kind: FieldKind; damage: number; radius: number };
export interface WeaponField extends DeathMark {
  position: Vector3;
  age: number;
  duration: number;
  /** A single impact waits until this time, then becomes a spent visual. */
  delay: number;
  spent: boolean;
  pulse: number;
}
export const FIELD_LIMIT = 96;
export const activeFields: WeaponField[] = [];
export function resetWeaponFields() {
  activeFields.length = 0;
}

export function placeField(
  kind: FieldKind,
  x: number,
  z: number,
  radius: number,
  damage: number,
  owner?: string,
  delay = 0,
  poolDuration = 0.6,
) {
  const mine = kind === 'fission_lattice';
  const ice = kind === 'thermal_collapse' || kind === 'cryo_foam_disperser';
  const duration = ice
    ? 2.6
    : mine
      ? 3.2
      : kind === 'caustic_pool'
        ? poolDuration
        : kind === 'event_horizon'
          ? 1.6
          : delay + 0.24;
  // Stacked blasts and pools in a dense horde share a footprint. Keep
  // room for telegraphed sky strikes even during an on-kill chain.
  const merge =
    ice ||
    kind === 'caustic_pool' ||
    kind === 'event_horizon' ||
    kind === 'shatter' ||
    kind === 'memory_leak' ||
    kind === 'heap_overflow';
  if (merge) {
    for (let i = activeFields.length - 1; i >= 0; i--) {
      const e = activeFields[i];
      if (e.kind !== kind || e.owner !== owner || e.spent) continue;
      const dx = e.position.x - x,
        dz = e.position.z - z;
      if (dx * dx + dz * dz > Math.min(1, radius * 0.3) ** 2) continue;
      if (e.age < 0.08) e.damage += damage;
      else if (ice || kind === 'caustic_pool' || kind === 'event_horizon') {
        e.age = 0;
        e.damage = Math.max(damage, e.damage);
      } else continue;
      e.radius = Math.max(radius, e.radius);
      return;
    }
  }
  const sky = kind === 'orbital_kill_ping' || kind === 'saturation_strike';
  if (activeFields.length >= (sky ? FIELD_LIMIT : FIELD_LIMIT - 16)) return;
  activeFields.push({
    kind,
    owner,
    position: new Vector3(x, 0.1, z),
    damage,
    radius,
    age: 0,
    delay,
    duration,
    pulse: 0,
    spent: false,
  });
}

/** Keep these independent so one pilot's frost cannot erase a teammate's leak. */
export function tagDeath(
  target: Entity,
  kind: FieldKind,
  damage: number,
  radius: number,
  owner?: string,
) {
  if (target.isBoss || target.isICE) return;
  if (kind === 'memory_leak' || kind === 'heap_overflow') {
    const prior = target.leakMark;
    if (prior && prior.owner === owner && prior.kind === 'heap_overflow' && kind === prior.kind) {
      prior.damage += damage;
    } else target.leakMark = { kind, damage, radius, owner };
  } else if (kind === 'shatter') target.iceMark = { kind, damage, radius, owner };
  else if (kind === 'neural_cascade') target.jamMark = { kind, damage, radius, owner };
}

function burst(e: Entity, mark: DeathMark) {
  placeField(
    mark.kind,
    e.position.x,
    e.position.z,
    mark.radius,
    mark.damage,
    mark.owner,
    mark.kind === 'shatter' ? 0.07 : 0.18,
  );
}
export function triggerDeathEffects(e: Entity) {
  if (e.leakMark) burst(e, e.leakMark);
  if (e.iceMark && (e.chill ?? 0) > 0) burst(e, e.iceMark);
  if (e.jamMark && (e.confusedTimer ?? 0) > 0) burst(e, e.jamMark);
  e.leakMark = e.iceMark = e.jamMark = undefined;
}

export function isSustained(kind: FieldKind) {
  return (
    kind === 'cryo_foam_disperser' ||
    kind === 'thermal_collapse' ||
    kind === 'event_horizon' ||
    kind === 'caustic_pool'
  );
}
type AreaHit = (field: WeaponField, damage: number) => void;
type Contact = (field: WeaponField) => boolean;

/** Reverse iteration keeps fields created by a kill out of the current
 * sweep and prevents a dense late wave from triggering a recursive chain. */
export function advanceFields(dt: number, hit?: AreaHit, contact?: Contact) {
  for (let i = activeFields.length - 1; i >= 0; i--) {
    const f = activeFields[i];
    const live = Math.min(dt, Math.max(0, f.duration - f.age));
    f.age += dt;
    if (hit && !f.spent) {
      if (isSustained(f.kind)) {
        f.pulse += live;
        if (f.pulse >= 0.16 || f.age >= f.duration) {
          const damage = f.damage * f.pulse;
          f.pulse = 0;
          if (damage > 0) hit(f, damage);
        }
      } else if (f.age >= f.delay && (f.kind !== 'fission_lattice' || contact?.(f))) {
        f.spent = true;
        if (f.kind === 'fission_lattice') f.duration = f.age + 0.14;
        hit(f, f.damage);
      }
    }
    if (f.age >= f.duration) activeFields.splice(i, 1);
  }
}

type Pilot = { c: string };
const quantize = (n: number) => Math.round(n * 1000);
/** Compact tuples use seat indices. A browser's ECS IDs never cross the wire. */
export function captureFields(players: Pilot[]) {
  if (!activeFields.length) return;
  return activeFields.map((f) => [
    FIELD_KINDS.indexOf(f.kind),
    players.findIndex((p) => p.c === f.owner),
    quantize(f.position.x),
    quantize(f.position.z),
    quantize(f.radius),
    quantize(f.damage),
    quantize(f.age),
    quantize(f.duration),
    quantize(f.delay),
    quantize(f.pulse),
    Number(f.spent),
  ]);
}

export function applyFields(data: unknown, players: Pilot[]) {
  if (!Array.isArray(data) || data.length > FIELD_LIMIT) {
    resetWeaponFields();
    return;
  }
  let n = 0;
  for (const row of data) {
    if (!Array.isArray(row) || row.length !== 11 || !row.every(Number.isSafeInteger)) continue;
    const [k, seat, x, z, r, power, age, duration, delay, pulse, spent] = row;
    const kind = FIELD_KINDS[k];
    if (
      !kind ||
      seat < -1 ||
      seat >= players.length ||
      Math.abs(x) > 500000 ||
      Math.abs(z) > 500000 ||
      r <= 0 ||
      r > 64000 ||
      power < 0 ||
      power > 1000000000 ||
      age < 0 ||
      age > duration ||
      duration > 12000 ||
      delay < 0 ||
      delay > duration ||
      pulse < 0 ||
      pulse > 500 ||
      spent < 0 ||
      spent > 1
    )
      continue;
    const f =
      activeFields[n] ??
      (activeFields[n] = {
        kind,
        position: new Vector3(),
        radius: 0,
        damage: 0,
        age: 0,
        duration: 0,
        delay: 0,
        pulse: 0,
        spent: false,
      });
    f.kind = kind;
    f.owner = players[seat]?.c ?? '#retired';
    f.position.set(x / 1000, 0.1, z / 1000);
    f.radius = r / 1000;
    f.damage = power / 1000;
    f.age = age / 1000;
    f.duration = duration / 1000;
    f.delay = delay / 1000;
    f.pulse = pulse / 1000;
    f.spent = !!spent;
    n++;
  }
  activeFields.length = n;
}
