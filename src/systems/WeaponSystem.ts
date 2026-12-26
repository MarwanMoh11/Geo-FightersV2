import { world, type Entity } from '../core/world';
import { Vector3, type Scene } from 'three';
import { isEvolvedWeapon } from '../core/WeaponRegistry';
import { playShoot } from '../core/audio';
import {
  getEffectiveDamage,
  getEffectiveAmount,
  getEffectiveCooldown,
  getEffectiveArea,
} from '../core/PlayerStats';
import { syncOrbitals } from './OrbitalSystem';
import { uiState } from '../core/UIState.svelte';
import { isManagedRoom } from '../core/net/party';
import { broadcastShoot } from '../core/network';
import { createCustomProjectileMesh, updateProjectileVisual } from '../core/projectileVisuals';
import { getActiveExploitBehaviours } from '../core/ExploitRegistry';
import { usingUltimate, choosing } from './CombatPlayers';
import {
  advanceFlight,
  callStrikes,
  gatherWeaponTargets,
  hasStrikeTarget,
  inPulseRange,
  nearestAim,
  surgeDamage,
  volleyAngle,
} from './weaponMotion';

const forward = new Vector3(),
  up = new Vector3(0, 1, 0),
  muzzle = new Vector3();
const ready: Entity[] = [];
const steering: Entity[] = [];

/** Iterate the indexed weapons once. Remote clients render from replicated
 * loadouts and aim, keeping shots off the reliable lobby connection. */
export function WeaponSystem(dt: number, scene: Scene) {
  const mirror = uiState.isMultiplayer && !uiState.isHost;
  const legacy = uiState.isMultiplayer && !isManagedRoom();
  let needsTargets = false;
  ready.length = steering.length = 0;
  for (const p of world.with('isProjectile', 'transform', 'projectile')) {
    if (p.isEnemyProjectile) continue;
    if (p.weaponId === 'magnetic_railstorm' && (p.projectile?.guideTime ?? 0) <= 0)
      steering.push(p);
    else if (!p.isOrbital) advanceFlight(p, dt);
    updateProjectileVisual(p, dt, scene);
  }
  for (const gun of world.with('isWeapon')) {
    const owner = gun.ownerId ? world.get(gun.ownerId) : undefined;
    const w = gun.weapon;
    if (
      !w ||
      !owner?.stats ||
      !owner.aimTarget ||
      owner.away ||
      owner.isDiving ||
      choosing(owner) ||
      (owner.health?.current ?? 0) <= 0 ||
      (legacy && mirror && !owner.isLocalPlayer)
    )
      continue;
    const character = owner.character;
    const ult = usingUltimate(owner);
    const surge = owner.isLocalPlayer ? uiState.insideOverclockZone : owner.inOverclock;
    const fireBuff = owner.isLocalPlayer ? uiState.shrineFireTimer : (owner.fireTimer ?? 0);
    let rate = surge ? 2 : 1;
    if (ult) {
      if (character === 'rail') rate *= 4;
      if (character === 'cypher') rate *= 2;
      if (character === 'flux' && owner.ultimateEffect === 'frenzy') rate *= 3;
    }
    if (fireBuff > 0) rate *= 1.5;
    w.cooldownTimer -= dt * rate;
    w.critClock = (w.critClock ?? 0) + dt;
    w.pierceClock = (w.pierceClock ?? 0) + dt;
    if (w.cooldownTimer > 0) continue;
    ready.push(gun);
    if (w.category === 'global' || gun.weaponId === 'swarm_intelligence' || w.bulletSpeed === 0)
      needsTargets = true;
  }
  gatherWeaponTargets(needsTargets, steering.length > 0);
  for (const shot of steering) advanceFlight(shot, dt);
  steering.length = 0;
  for (const gun of ready) {
    const w = gun.weapon!;
    const owner = world.get(gun.ownerId!)!;
    const pulse = w.bulletSpeed === 0 && (w.bulletExplodeRadius ?? 0) > 0;
    const strike = gun.weaponId === 'orbital_kill_ping' || gun.weaponId === 'saturation_strike';
    if (
      (strike && !hasStrikeTarget()) ||
      (pulse &&
        !inPulseRange(
          owner,
          w.bulletExplodeRadius! * getEffectiveArea(w.areaScale ?? 1, owner.stats!),
          w.damage > 0,
        ))
    ) {
      w.cooldownTimer = 0;
      continue;
    }
    aim(owner, w.category === 'global');
    fireWeapon(gun, owner, scene, false);
    if (w.category !== 'orbit' && w.category !== 'global') owner.recoilTimer = 0.1;
    const cooldown = Math.max(0.018, w.fireRate * getEffectiveCooldown(owner.stats!));
    w.cooldownTimer = Math.max(0, w.cooldownTimer + cooldown);
    if (legacy && owner.isLocalPlayer)
      broadcastShoot({
        weaponId: gun.weaponId ?? '',
        ownerId: owner.id!,
        dir: { x: forward.x, z: forward.z },
      });
  }
  ready.length = 0;
}

function aim(owner: Entity, global: boolean) {
  const position = global ? nearestAim(owner) : owner.aimTarget!;
  forward.subVectors(position, owner.position).setY(0).normalize();
  if (!forward.lengthSq()) forward.set(0, 0, 1);
}

/** A periodic exploit charges on the weapon, not on a projectile that may
 * already have hit something before the first proc interval elapses. */
function fireWeapon(gun: Entity, owner: Entity, scene: Scene, legacyVisual: boolean) {
  const w = gun.weapon!,
    stats = owner.stats!;
  const count = getEffectiveAmount(w.bulletCount ?? 1, stats);
  const id = gun.weaponId;
  const damage = surgeDamage(
    id,
    getEffectiveDamage(w.damage, stats),
    stats.curse,
    world.count('isEnemy'),
  );
  const area = getEffectiveArea(w.areaScale ?? 1, stats);
  const width = (w.bulletWidth ?? 0.2) * area,
    length = (w.bulletLength ?? 1) * area;
  if (w.category === 'orbit') {
    syncOrbitals(scene, gun, owner, count, damage, width, length, area);
    return;
  }
  const speed =
    w.bulletSpeed *
    stats.projectileSpeed *
    ((owner.isLocalPlayer ? uiState.insideOverclockZone : owner.inOverclock) ? 1.5 : 1);
  const radius = (w.bulletExplodeRadius ?? 0) * area;
  const pulse = speed === 0 && radius > 0;
  const mods = getActiveExploitBehaviours(owner.exploitSlots);
  const crit = !!mods.critProc && (w.critClock ?? 0) >= mods.critProc.every;
  const pierce = !!mods.pierceProc && (w.pierceClock ?? 0) >= mods.pierceProc.every;
  if (crit) w.critClock = 0;
  if (pierce) w.pierceClock = 0;
  if (owner.isLocalPlayer) {
    playShoot(id, !!id && isEvolvedWeapon(id));
  }
  if (id === 'orbital_kill_ping' || id === 'saturation_strike') {
    if (!legacyVisual && (!uiState.isMultiplayer || uiState.isHost))
      callStrikes(owner, id, count, crit ? Math.round(damage * 2.5) : damage, radius);
    return;
  }
  const leak = id === 'memory_leak' || id === 'heap_overflow';
  const returns = id === 'echo_javelin' || id === 'nanofiber_guillotine';
  const rotor = id === 'gale_rotor' || id === 'cyclone_core';
  const mine = id === 'shard_mines' || id === 'fission_lattice';
  const echo = id === 'resonance_storm';
  const spread = ((w.bulletSpread ?? 0) * Math.PI) / 180;
  for (let i = 0; i < count; i++) {
    const dir = forward.clone();
    const offset = volleyAngle(i, count, spread);
    if (offset) dir.applyAxisAngle(up, offset);
    const mesh = createCustomProjectileMesh(gun.weaponId ?? '', w.bulletColor, width, length, dir);
    muzzle.copy(owner.position);
    if (!pulse) muzzle.addScaledVector(dir, 0.45);
    mesh.position.copy(muzzle);
    mesh.castShadow = false;
    scene.add(mesh);
    world.add({
      isProjectile: true,
      weaponId: gun.weaponId,
      ownerConnId: owner.connectionId,
      ownerId: owner.id,
      position: mesh.position,
      velocity: dir.multiplyScalar(speed),
      lifeTimer: 0,
      maxLife: w.bulletLifetime * stats.duration,
      transform: mesh,
      damage,
      color: w.bulletColor,
      hitRadius: Math.max(0.15, (mine ? 0.59 : 0.3) * area),
      ...(legacyVisual ? { visualOnly: true } : {}),
      ...(pulse ? { isPulse: true } : {}),
      projectile: {
        pierce: echo ? 1 : (w.bulletPierce ?? 1),
        explodeRadius: leak ? 0 : radius,
        burstRadius: leak ? radius : undefined,
        returnPierce: returns ? w.bulletPierce : undefined,
        rotorAngle: rotor ? Math.atan2(dir.x, dir.z) : undefined,
        knockback: w.knockback ?? 5,
        hitList: [],
        confusionDuration: damage === 0 && radius > 0 ? 3 : 0,
        ricochetLeft: echo ? 32 : mods.ricochet?.bounces,
        ricochetDamageMult: echo ? 1 : mods.ricochet?.damageMult,
        chainLeft: id === 'tesla_matrix' ? 2 + (mods.chain?.chains ?? 0) : mods.chain?.chains,
        chainRange: mods.chain?.range,
        critProc: crit,
        pierceProcOnProc: pierce,
      },
    });
  }
}

/** Compatibility with v1 servers during a rolling deployment. */
export function fireWeaponRemote(
  scene: Scene,
  owner: Entity,
  weaponId: string,
  dir: { x: number; z: number },
) {
  if (!owner.stats || isManagedRoom()) return;
  for (const gun of world.with('isWeapon')) {
    if (gun.ownerId !== owner.id || gun.weaponId !== weaponId || !gun.weapon) continue;
    forward.set(dir.x, 0, dir.z).normalize();
    fireWeapon(gun, owner, scene, true);
    return;
  }
}
