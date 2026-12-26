import { Material, Mesh } from 'three';
import type { Entity } from './world';

/** Most effects use immutable cached graphics. Fading rings and anomaly
 * zones own a material instance, even when a run ends before their TTL. */
export function detachTransform(entity: Entity) {
  const node = entity.transform;
  if (!node) return;
  node.removeFromParent();
  if (
    (entity.ringGrow !== undefined || entity.isAnomaly) &&
    node instanceof Mesh &&
    node.material instanceof Material
  ) {
    node.material.dispose();
  }
}
