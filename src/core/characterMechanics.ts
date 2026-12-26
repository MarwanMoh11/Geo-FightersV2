import { world, type Entity } from './world';
import * as THREE from 'three';
import { spawnBlastFX } from '../systems/combatEffects';
import { shockBlast } from '../systems/CollisionSystem';
import { getWeaponStatsAtLevel } from './WeaponRegistry';
import { createCustomProjectileMesh } from './projectileVisuals';

export interface OverloadContext {
  player: Entity;
  scene: THREE.Scene;
  dt: number;
  authority: boolean;
}

const _dirVec = new THREE.Vector3();

export function cypherRebootSurgeActivate({ player }: OverloadContext) {
  for (const w of world.with('isWeapon', 'ownerId')) {
    if (w.ownerId === player.id && w.weapon) {
      w.weapon.cooldownTimer = 0;
    }
  }
}

export function titanAftershockActivate({ player }: OverloadContext) {
  player.aftershockTimer = 0;
}

export function titanAftershockTick({ player, scene, dt, authority }: OverloadContext) {
  player.aftershockTimer = (player.aftershockTimer ?? 0) + dt;
  if (player.aftershockTimer < 0.5) return;
  player.aftershockTimer -= 0.5;
  spawnBlastFX(player.position, 5, 0xff8844);
  if (authority) shockBlast(player, scene, 5, 30, 0.2, 4);
}

export function fluxChaosEchoActivate({ player, scene }: OverloadContext) {
  const first = player.weaponSlots?.[0];
  const weaponDamage = first
    ? (getWeaponStatsAtLevel(first.weaponId, first.level)?.damage ?? 25)
    : 25;
  const rotation = player.aimTarget
    ? Math.atan2(player.aimTarget.z - player.position.z, player.aimTarget.x - player.position.x)
    : 0;
  const echoDamage = Math.round(weaponDamage * 0.5);

  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * Math.PI * 2 + rotation;
    const dir = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
    const speed = 15;
    const mesh = createCustomProjectileMesh('flux_echo', 0xff3377, 0.2, 1.0, dir);
    _dirVec.copy(dir).multiplyScalar(0.6).add(player.position);
    mesh.position.copy(_dirVec);
    mesh.castShadow = false;
    scene.add(mesh);

    world.add({
      isProjectile: true,
      weaponId: 'flux_echo',
      ownerConnId: player.connectionId,
      position: mesh.position,
      velocity: dir.multiplyScalar(speed),
      lifeTimer: 0,
      maxLife: 2,
      transform: mesh,
      damage: echoDamage,
      projectile: {
        pierce: 0,
        explodeRadius: 0,
        knockback: 5,
        hitList: [],
        spinSpeed: 0,
        confusionDuration: 0,
      },
    });
  }
}
