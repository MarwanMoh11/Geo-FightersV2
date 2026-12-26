import type { InstancedBufferAttribute, InstancedMesh } from 'three';

function upload(attribute: InstancedBufferAttribute, count: number) {
  // Ranges count scalar components. Clear any unconsumed request from a
  // skipped render (background tab, dive camera or context restoration).
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, count * attribute.itemSize);
  attribute.needsUpdate = true;
}

/** The renderer fills each batch from slot zero every frame. Publish only
 * that prefix, even if its buffer is sized for a much denser encounter. */
export function publishInstances(mesh: InstancedMesh, count = mesh.count) {
  mesh.count = count;
  mesh.visible = count > 0;
  if (!mesh.visible) return;
  upload(mesh.instanceMatrix, count);
  if (mesh.instanceColor) upload(mesh.instanceColor, count);
}
