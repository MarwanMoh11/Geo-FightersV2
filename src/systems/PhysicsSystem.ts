import { turnBack } from './weaponMotion';
import { world, type Entity } from '../core/world';
import { arenaWalls, BOSS_RADIUS, PLAYER_RADIUS, constrainPosition } from './arenaCollision';

const ENEMY_RADIUS = 0.5;
const PROJECTILE_RADIUS = 0.3;

function syncPose(entity: Entity) {
  entity.position.y = 0.5;
  entity.velocity.y = 0;
  if (entity.transform && entity.transform.position !== entity.position) {
    entity.transform.position.copy(entity.position);
  }
}

/** Clip a warning to the exact cover that stops the incoming projectile. */
export function clipFireLane(x: number, z: number, end: { x: number; z: number }) {
  arenaWalls().clipShot(x, z, end, PROJECTILE_RADIUS);
}

/** Motion owners are indexed. Loot, orbitals, debris and flat effects have their own systems. */
export function PhysicsSystem(dt: number) {
  const walls = arenaWalls();

  for (const player of world.with('isLocalPlayer')) {
    if (player.away) continue;
    const dx = player.velocity.x * dt;
    const dz = player.velocity.z * dt;
    // Usually one step. Limit travel during a strong knockback so the player
    // cannot jump through a thin obstacle or end on the opposite face.
    const steps = Math.min(128, Math.max(1, Math.ceil(Math.hypot(dx, dz) / PLAYER_RADIUS)));
    for (let i = 0; i < steps; i++) {
      player.position.x += dx / steps;
      player.position.z += dz / steps;
      constrainPosition(player.position, PLAYER_RADIUS, walls);
    }
    syncPose(player);
  }

  // EnemySystem and FinaleBoss move these actors once, before wall resolution.
  for (const enemy of world.with('isEnemy')) {
    if (enemy.isICE) continue;
    constrainPosition(enemy.position, enemy.isBoss ? BOSS_RADIUS : ENEMY_RADIUS, walls);
    syncPose(enemy);
  }

  for (const shot of world.with('isProjectile')) {
    if (shot.isOrbital) continue;
    const { x, z } = shot.position;
    shot.prevShotX = x;
    shot.prevShotZ = z;
    shot.prevShotLife = shot.lifeTimer;
    // Both real bolts and guest mirrors use the same projectile factory.
    // LifecycleSystem consumes this frame's prediction time after motion.
    const step = shot.predictionLeft === undefined ? dt : Math.min(dt, shot.predictionLeft);
    shot.position.x += shot.velocity.x * step;
    shot.position.z += shot.velocity.z * step;
    if (
      shot.maxLife !== undefined &&
      walls.clipShot(x, z, shot.position, shot.hitRadius ?? PROJECTILE_RADIUS)
    ) {
      if (shot.predictionLeft !== undefined) shot.predictionLeft = 0;
      else if (!turnBack(shot)) shot.lifeTimer = shot.maxLife;
    }
    syncPose(shot);
  }
}
