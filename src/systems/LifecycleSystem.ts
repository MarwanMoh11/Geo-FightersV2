import { world } from '../core/world';
import { detachTransform } from '../core/detach';

/** Expire projectiles and short-lived effects, including those on a sub-scene. */
export function LifecycleSystem(dt: number) {
  for (const entity of world.with('lifeTimer', 'maxLife')) {
    if (entity.lifeTimer === undefined || entity.maxLife === undefined) continue;
    if (entity.predictionLeft !== undefined) {
      // Timed arena mirrors leave via the host snapshot's sweep. Never
      // dispose their transforms between the last two packets of an attack.
      const step = Math.min(dt, entity.predictionLeft);
      entity.lifeTimer = Math.min(entity.maxLife, entity.lifeTimer + step);
      entity.predictionLeft -= step;
      continue;
    }
    entity.lifeTimer += dt;
    if (entity.lifeTimer >= entity.maxLife) {
      detachTransform(entity);
      world.remove(entity);
    }
  }
}
