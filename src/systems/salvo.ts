import type { Entity } from '../core/world';

export const SHOT_LIFETIME = 2.5;
const hydra = {
  angles: [-0.33, 0, 0.33],
  windup: 0.8,
  cooldown: 2.2,
  speed: 7,
  damage: 7,
  color: 0xff4965,
};
const overseer = {
  angles: Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4),
  windup: 1.1,
  cooldown: 2.8,
  speed: 8,
  damage: 9,
  color: 0xff54b9,
};
export function salvo(type?: string) {
  return type === 'hydra' ? hydra : type === 'overseer' ? overseer : undefined;
}

export function aimingSalvo(e: Entity) {
  return !!e.winding && !!salvo(e.enemyType);
}

/** Lock once. Rendering, migration and firing all use the snapshot's pose,
 * winding flag and countdown. No separate attack message can arrive late. */
export function advanceSalvo(e: Entity, target: Entity | null, dt: number) {
  const attack = salvo(e.enemyType);
  if (!attack) return;
  const wait = Math.max(0, (e.abilityTimer ?? 0) - dt);
  e.abilityTimer = wait;
  if (!target || (e.confusedTimer ?? 0) > 0) {
    e.winding = false;
    e.telegraph = 0;
    return;
  }
  if (e.winding) {
    e.telegraph = wait;
    if (wait > 1e-8) return;
    e.winding = false;
    e.telegraph = 0;
    e.abilityTimer = attack.cooldown;
    return attack;
  }
  if (wait > 1e-8) return;
  const dx = target.position.x - e.position.x;
  const dz = target.position.z - e.position.z;
  if (dx * dx + dz * dz > (attack.speed * SHOT_LIFETIME - 1) ** 2) return;
  e.rotationY = Math.atan2(dx, dz);
  e.velocity.set(0, 0, 0);
  e.winding = true;
  e.telegraph = e.abilityTimer = attack.windup;
}
