import { world, type Entity } from '../core/world';
import { publishInstances } from '../core/instances';
import * as THREE from 'three';

const GRAVITY = 25;
const FLOOR = 0.05;
const RESTITUTION = 0.4;
const MAX_PARTICLES = 2000;
const explosionGeo = new THREE.BoxGeometry(0.12, 0.12, 0.12);
const particleMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });

let instancedMesh: THREE.InstancedMesh | null = null;
const tempScale = new THREE.Vector3();
const tempRotation = new THREE.Euler();
const tempQuaternion = new THREE.Quaternion();
const tempMatrix = new THREE.Matrix4();
const tempColor = new THREE.Color();

function advanceDebris({ position, velocity }: Entity, dt: number) {
  position.x += velocity.x * dt;
  position.z += velocity.z * dt;
  if (position.y === FLOOR && velocity.y === 0) return;

  // Solve the ballistic arc up to the floor, then spend any remaining time on
  // the rebound. Discarding that time makes low-frame-rate sparks bounce late.
  let height = Math.max(0, position.y - FLOOR);
  let speed = velocity.y;
  while (dt > 0) {
    const next = height + (speed - 0.5 * GRAVITY * dt) * dt;
    if (next > 0) {
      height = next;
      speed -= GRAVITY * dt;
      break;
    }
    const impact = Math.sqrt(speed * speed + 2 * GRAVITY * height);
    dt -= (speed + impact) / GRAVITY;
    height = 0;
    speed = impact * RESTITUTION;
    if (speed < 0.2) {
      speed = 0;
      break;
    }
  }
  position.y = FLOOR + height;
  velocity.y = speed;
}

function writeParticle(scene: THREE.Scene, entity: Entity, index: number, scale: number) {
  if (!instancedMesh) {
    instancedMesh = new THREE.InstancedMesh(explosionGeo, particleMaterial, MAX_PARTICLES);
    instancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    instancedMesh.instanceColor = new THREE.InstancedBufferAttribute(
      new Float32Array(MAX_PARTICLES * 3),
      3,
    ).setUsage(THREE.DynamicDrawUsage);
    instancedMesh.frustumCulled = false;
    scene.add(instancedMesh);
  }

  tempScale.set(
    (entity.scaleX ?? 1) * scale,
    (entity.scaleY ?? 1) * scale,
    (entity.scaleZ ?? 1) * scale,
  );
  tempRotation.set(entity.rotationX ?? 0, 0, entity.rotationZ ?? 0);
  tempQuaternion.setFromEuler(tempRotation);
  tempMatrix.compose(entity.position, tempQuaternion, tempScale);
  instancedMesh.setMatrixAt(index, tempMatrix);
  tempColor.setHex(entity.particleColor ?? 0xffffff);
  instancedMesh.setColorAt(index, tempColor);
}

/** LifecycleSystem owns aging. Integrate and batch each surviving shard once. */
export function ParticleSystem(dt: number, scene?: THREE.Scene) {
  if (scene && instancedMesh && instancedMesh.parent !== scene) {
    instancedMesh.removeFromParent();
    instancedMesh.dispose();
    instancedMesh = null;
  }

  let count = 0;
  for (const entity of world.with('isParticle')) {
    const { lifeTimer, maxLife, transform, ringGrow } = entity;
    if (lifeTimer === undefined || !maxLife) continue;
    const age = Math.min(lifeTimer / maxLife, 1);

    // Several authored effects use particle lifetimes just for cleanup. Keep
    // their mesh heights, zone footprints, and lightning lengths intact.
    if (!entity.isInstancedParticle && entity.spinX === undefined && entity.spinZ === undefined) {
      if (!transform) continue;
      entity.position.y = transform.position.y;
      if (ringGrow !== undefined) {
        // FinaleBoss damages at age * radius. Keep the leading edge on that
        // exact circle. Purely cosmetic bursts ease out as they expand.
        const scale = entity.isBossShockwave
          ? age * (1 + ringGrow)
          : 1 + (1 - (1 - age) ** 2) * ringGrow;
        transform.scale.setScalar(scale);
        if (transform instanceof THREE.Mesh && transform.material instanceof THREE.Material) {
          transform.material.opacity = 0.8 * (1 - age);
        }
      }
      continue;
    }

    advanceDebris(entity, dt);
    // Integrate the linear spin fade over the frame, using the end-of-frame age.
    const spinTime = dt * (1 - Math.max(0, age - (0.5 * dt) / maxLife));
    const spinX = (entity.spinX ?? 10) * spinTime;
    const spinZ = (entity.spinZ ?? 5) * spinTime;
    const scale = Math.max(1 - age * age, 0.001);

    if (entity.isInstancedParticle) {
      entity.rotationX = (entity.rotationX ?? 0) + spinX;
      entity.rotationZ = (entity.rotationZ ?? 0) + spinZ;
      if (scene && count < MAX_PARTICLES) writeParticle(scene, entity, count++, scale);
    } else if (transform) {
      transform.position.copy(entity.position);
      transform.rotation.x += spinX;
      transform.rotation.z += spinZ;
      transform.scale.setScalar(scale);
    }
  }

  if (scene && instancedMesh) publishInstances(instancedMesh, count);
}
