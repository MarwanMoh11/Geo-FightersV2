import { Vector3, type Scene } from 'three';
import type { Entity } from '../core/world';
import { WEAPONS } from '../core/WeaponRegistry';
import type { CombatGrid } from './combatGrid';
import {
  advanceFields,
  activeFields,
  placeField,
  tagDeath,
  type WeaponField,
} from './weaponFields';
import { playExplosion } from '../core/audio';
import { ownerOf } from './CombatPlayers';

type Hit = (
  e: Entity,
  dmg: number,
  v: Vector3,
  k: number,
  scene: Scene,
  style: 'aoe',
  weapon: string,
  color: number | undefined,
  id?: string,
) => void;
const impulse = new Vector3();

/** Frost and gravity pulses share the frame's broad phase with projectiles.
 * Delay death effects until the next frame. Re-entering grid.near() from a
 * kill callback would invalidate the outer hit list. */
export function resolveFields(scene: Scene, grid: CombatGrid, dt: number, apply: Hit) {
  if (!activeFields.length) return;
  function touches(f: WeaponField) {
    return grid
      .near(f.position.x, f.position.z, Math.min(1.5, f.radius * 0.47))
      .some((e) => !e.phased && (e.health?.current ?? 0) > 0);
  }
  function hit(f: WeaponField, amount: number) {
    const sky = f.kind === 'orbital_kill_ping' || f.kind === 'saturation_strike';
    const ice = f.kind === 'cryo_foam_disperser' || f.kind === 'thermal_collapse';
    const pull = f.kind === 'event_horizon';
    const color = WEAPONS[f.kind]?.color ?? (f.kind === 'caustic_pool' ? 0x84e752 : 0x70eaff);
    if (sky && ownerOf(f.owner)?.isLocalPlayer) playExplosion();
    for (const e of grid.near(f.position.x, f.position.z, f.radius)) {
      if (e.phased || !e.health || e.health.current <= 0) continue;
      if (!e.isBoss) {
        if (ice) {
          e.chill = Math.min(1, (e.chill ?? 0) + 0.3);
          if (f.kind === 'thermal_collapse' && !e.iceMark)
            tagDeath(e, 'shatter', f.damage * 1.6, f.radius * 0.68, f.owner);
        } else if (f.kind === 'neural_cascade') {
          e.confusedTimer = Math.max(e.confusedTimer ?? 0, 2.4);
          e.confusedBy = f.owner;
          // A cleared group can carry the signal into the next one. Each
          // hop loses power, so an ongoing swarm cannot self-trigger forever.
          if (f.damage >= 2 && (!e.jamMark || e.jamMark.damage < f.damage * 0.6))
            tagDeath(e, 'neural_cascade', f.damage * 0.6, f.radius, f.owner);
        }
      }
      impulse.subVectors(e.position, f.position).setY(0);
      const force = pull ? -12 : sky ? 15 : f.kind === 'shatter' ? 7 : 0;
      apply(e, amount, impulse, force, scene, 'aoe', f.kind, color, f.owner);
    }
  }
  advanceFields(dt, hit, touches);
}

export function leaveField(b: Entity, x: number, z: number) {
  const radius = b.projectile!.explodeRadius,
    damage = b.damage ?? 0;
  switch (b.weaponId) {
    case 'cryo_foam_disperser':
    case 'thermal_collapse':
      placeField(b.weaponId, x, z, radius, Math.max(2, damage * 0.65), b.ownerConnId);
      break;
    case 'event_horizon':
      placeField(b.weaponId, x, z, radius * 1.2, damage * 0.4, b.ownerConnId);
      break;
    case 'fission_lattice':
      for (let i = 0; i < 3; i++) {
        const theta = (i * 2 * Math.PI) / 3 + Math.atan2(b.velocity.z, b.velocity.x);
        placeField(
          'fission_lattice',
          x + Math.cos(theta) * radius * 0.86,
          z + Math.sin(theta) * radius * 0.86,
          radius * 0.48,
          damage * 0.65,
          b.ownerConnId,
          0.18,
        );
      }
  }
}

export function impactStatus(b: Entity, e: Entity) {
  if (e.isBoss || e.isICE) return;
  const damage = b.damage ?? 1;
  const radius = b.projectile!.explodeRadius;
  switch (b.weaponId) {
    case 'emp_pulse_node':
      e.stunTimer = Math.max(e.stunTimer ?? 0, 0.65);
      break;
    case 'blackout_field':
      e.stunTimer = Math.max(e.stunTimer ?? 0, 0.84);
      break;
    case 'cryo_foam_disperser':
    case 'thermal_collapse':
      e.chill = Math.min(1, (e.chill ?? 0) + 0.46);
      if (b.weaponId === 'thermal_collapse')
        tagDeath(e, 'shatter', damage, radius * 0.68, b.ownerConnId);
      break;
    case 'neural_cascade':
      e.confusedTimer = Math.max(e.confusedTimer ?? 0, 3);
      e.confusedBy = b.ownerConnId;
      tagDeath(e, 'neural_cascade', damage, radius, b.ownerConnId);
      break;
    case 'memory_leak':
    case 'heap_overflow':
      tagDeath(e, b.weaponId, damage * 2, b.projectile!.burstRadius ?? 2, b.ownerConnId);
      break;
  }
}
