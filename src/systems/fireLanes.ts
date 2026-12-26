import {
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  type Scene,
  Vector3,
} from 'three';
import { publishInstances } from '../core/instances';
import type { Entity } from '../core/world';
import { clipFireLane } from './PhysicsSystem';
import { salvo, SHOT_LIFETIME } from './salvo';

const pose = new Matrix4();
const scale = new Vector3();
const end = { x: 0, z: 0 };
const MAX_LANES = 96;
let lanes: ReturnType<typeof build> | undefined;
let count = 0;

/** A dark edge, rose stripe and white chevrons hold up over both decks.
 * The warning stays visible in a swarm without pulsing or strobing. */
function build() {
  const vertices: number[] = [];
  const tints: number[] = [];
  function band(
    x: number,
    width: number,
    z: number,
    rise: number,
    depth: number,
    hex: number,
    alpha: number,
  ) {
    const color = new Color(hex);
    for (const [u, v] of [
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ]) {
      vertices.push(x + u * width, 0, z + u * rise + v * depth);
      tints.push(color.r, color.g, color.b, alpha);
    }
  }
  band(-0.56, 1.12, 0, 0, 1, 0x140a21, 0.36);
  band(-0.45, 0.9, 0, 0, 1, 0xff2344, 0.27);
  for (const edge of [-0.5, 0.42]) band(edge, 0.08, 0, 0, 1, 0xff5672, 0.92);
  for (let i = 1; i <= 5; i++) {
    band(-0.34, 0.34, i * 0.18, 0.012, 0.009, 0xffe1cd, 0.95);
    band(0, 0.34, i * 0.18 + 0.012, -0.012, 0.009, 0xffe1cd, 0.95);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(tints, 4));
  const material = new MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    side: DoubleSide,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    forceSinglePass: true,
  });
  const mesh = new InstancedMesh(geometry, material, MAX_LANES);
  mesh.name = 'miniboss-lanes';
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.renderOrder = 6;
  return mesh;
}

export function markFireLanes(enemy: Entity) {
  const attack = salvo(enemy.enemyType);
  if (!attack || !enemy.winding) return;
  const remaining = Math.max(0, enemy.telegraph ?? 0);
  const progress = 1 - Math.min(1, remaining / attack.windup);
  const { x, z } = enemy.position;
  for (const offset of attack.angles) {
    if (count >= MAX_LANES) break;
    const yaw = (enemy.rotationY ?? 0) + offset;
    const range = attack.speed * SHOT_LIFETIME;
    end.x = x + Math.sin(yaw) * range;
    end.z = z + Math.cos(yaw) * range;
    clipFireLane(x, z, end);
    const length = Math.hypot(end.x - x, end.z - z);
    // Start at the edge of the armored body. Preserve the wall-clipped
    // endpoint and leave the iris and its ground ring unobstructed.
    const radius = (enemy.size ?? 1) * 0.51;
    if (length - radius < 0.1) continue;
    pose.makeRotationY(yaw).scale(scale.set(0.79 + progress * 0.37, 1, length - radius));
    pose.setPosition(x + Math.sin(yaw) * radius, 0.12, z + Math.cos(yaw) * radius);
    (lanes ??= build()).setMatrixAt(count++, pose);
  }
}

export function publishFireLanes(scene: Scene) {
  if (!lanes) return;
  if (count && lanes.parent !== scene) scene.add(lanes);
  publishInstances(lanes, count);
  if (!count) lanes.removeFromParent();
  count = 0;
}
