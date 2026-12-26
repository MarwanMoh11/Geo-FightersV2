import { swarmCenter } from './weaponMotion';
import { world, type Entity } from '../core/world';
import { createCustomProjectileMesh } from '../core/projectileVisuals';
import { Vector3, type Scene } from 'three';

/** Release history each half-second. An orbit can hit the same boss on its
 * next pass, and a long run cannot accumulate thousands of old enemy ids. */
const groups = new WeakMap<Entity, Entity[]>();
export function OrbitalSystem(dt: number) {
  for (const orb of world.with('isOrbital')) {
    const data = orb.orbitalData;
    if (!data || !orb.transform) continue;
    const owner = world.get(data.ownerId);
    if (!owner) {
      orb.transform.removeFromParent();
      world.remove(orb);
      continue;
    }
    const active = !owner.away && !owner.isDiving && (owner.health?.current ?? 0) > 0;
    orb.transform.visible = active;
    if (!active) continue;
    orb.tick = (orb.tick ?? 0) + dt;
    if (orb.tick >= 0.5) {
      orb.tick -= 0.5;
      if (orb.projectile) orb.projectile.hitList.length = 0;
    }
    data.angle = (data.angle + dt * data.orbitSpeed) % (2 * Math.PI);
    if (data.swarmX !== undefined) {
      const gain = 1 - Math.exp(-5 * dt);
      data.shiftX = (data.shiftX ?? 0) + (data.swarmX - (data.shiftX ?? 0)) * gain;
      data.shiftZ = (data.shiftZ ?? 0) + (data.swarmZ! - (data.shiftZ ?? 0)) * gain;
    }
    orb.position.set(
      owner.position.x + (data.shiftX ?? 0) + Math.cos(data.angle) * data.orbitRadius,
      0.8,
      owner.position.z + (data.shiftZ ?? 0) + Math.sin(data.angle) * data.orbitRadius,
    );
    orb.transform.rotation.y = -data.angle + Math.PI / 2;
  }
}

/** Only re-space a group when the equipped count changes, never per orb per frame. */
export function syncOrbitals(
  scene: Scene,
  gun: Entity,
  owner: Entity,
  count: number,
  damage: number,
  width: number,
  length: number,
  area: number,
) {
  if (!owner.id || !gun.weapon || !gun.weaponId) return;
  const curtain = gun.weaponId === 'photon_curtain';
  if (curtain) count = Math.max(10, count);
  const swarm = gun.weaponId === 'swarm_intelligence' ? swarmCenter(owner) : null;
  const list = groups.get(gun) ?? [];
  if (!groups.has(gun)) groups.set(gun, list);
  for (let i = list.length - 1; i >= 0; i--)
    if (world.get(list[i].id!) !== list[i]) list.splice(i, 1);
  const sizeChanged = list.length !== count;
  const angle = list[0]?.orbitalData?.angle ?? 0;
  while (list.length > count) {
    const orb = list.pop()!;
    orb.transform?.removeFromParent();
    world.remove(orb);
  }
  const blade = gun.weaponId === 'photon_blades' || gun.weaponId === 'photon_curtain';
  while (list.length < count) {
    const mesh = createCustomProjectileMesh(
      gun.weaponId,
      gun.weapon.bulletColor,
      width,
      length,
      new Vector3(0, 0, 1),
    );
    mesh.position.copy(owner.position);
    mesh.castShadow = false;
    scene.add(mesh);
    list.push(
      world.add({
        isOrbital: true,
        isProjectile: true,
        weaponId: gun.weaponId,
        ownerConnId: owner.connectionId,
        position: mesh.position,
        velocity: new Vector3(),
        transform: mesh,
        color: gun.weapon.bulletColor,
        damage,
        orbitalData: {
          ownerId: owner.id,
          angle: 0,
          orbitSpeed: blade ? -2.125 : 2.5,
          orbitRadius: blade ? 5 : 3.5,
        },
        projectile: { pierce: 999, explodeRadius: 0, knockback: 5, hitList: [] },
      }),
    );
  }
  for (let i = 0; i < list.length; i++) {
    const orb = list[i];
    if (sizeChanged) orb.orbitalData!.angle = angle + (i / count) * Math.PI * 2;
    const data = orb.orbitalData!;
    if (swarm) {
      data.swarmX = swarm.x;
      data.swarmZ = swarm.z;
    }
    orb.hitRadius = curtain
      ? Math.max(0.54 * area, 5 * Math.sin(Math.PI / count))
      : (blade ? 0.54 : 0.42) * area;
    orb.damage = damage;
  }
}
