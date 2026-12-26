import * as THREE from 'three';
import { world } from '../core/world';
import { publishInstances } from '../core/instances';
import { WEAPONS } from '../core/WeaponRegistry';
import { scaleParticleCount } from '../core/quality';
import { areFlashesReduced, isMotionReduced } from '../core/SettingsManager';

const RINGS = 96,
  ARCS = 80;
const root = new THREE.Group();
root.name = 'combat-effects';
const stamp = new THREE.Object3D(),
  color = new THREE.Color();
const layers: THREE.InstancedMesh[] = [];

function layer(name: string, geometry: THREE.BufferGeometry, count: number) {
  const material = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.renderOrder = 8;
  root.add(mesh);
  layers.push(mesh);
  return mesh;
}

// A single ribbon with a bright central spine and a short fork, aligned to +Z.
// The geometry is shared across all arcs, including those fired by teammates.
function lightning() {
  const points: number[] = [];
  const index: number[] = [];
  function line(path: number[][], width: number) {
    for (let i = 0; i < path.length; i++) {
      const [x, z] = path[i];
      const n = points.length / 3;
      const w = i === 0 || i === path.length - 1 ? 0.018 : width;
      points.push(x - w, 0, z, x + w, 0, z);
      if (i) index.push(n - 2, n - 1, n, n, n - 1, n + 1);
    }
  }
  line(
    [
      [0, 0],
      [-0.09, 0.15],
      [0.18, 0.35],
      [-0.04, 0.38],
      [0.12, 0.62],
      [-0.15, 0.77],
      [0, 1],
    ],
    0.052,
  );
  line(
    [
      [0.12, 0.62],
      [0.33, 0.7],
      [0.24, 0.73],
      [0.48, 0.83],
    ],
    0.025,
  );
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setIndex(index);
  return geometry;
}

const waveLayer = layer(
  'blast-waves',
  new THREE.RingGeometry(0.92, 1, 48).rotateX(-Math.PI / 2),
  RINGS,
);
const arcLayer = layer('chain-lightning', lightning(), ARCS);
const waves = Array.from({ length: RINGS }, () => ({
  x: 0,
  z: 0,
  radius: 0,
  color: 0,
  life: 0,
  ttl: 0,
}));
const arcs = Array.from({ length: ARCS }, () => ({ x: 0, z: 0, angle: 0, length: 0, life: 0 }));
let nextWave = 0,
  nextArc = 0;
const ARC_LIFE = 0.16;

/** Effects have a fixed budget, independent of a weapon's pierce count.
 * Saturating it only retires the oldest visual, never a gameplay entity. */
export function spawnBlastFX(pos: THREE.Vector3, radius: number, color = 0x9900ff, ttl = 0.35) {
  const wave = waves[nextWave];
  nextWave = (nextWave + 1) % RINGS;
  wave.x = pos.x;
  wave.z = pos.z;
  wave.radius = radius;
  wave.color = color;
  wave.ttl = wave.life = ttl;
}

export function spawnChainArc(from: THREE.Vector3, to: THREE.Vector3) {
  const dx = to.x - from.x,
    dz = to.z - from.z;
  const length = Math.hypot(dx, dz);
  if (length < 0.01) return;
  const arc = arcs[nextArc];
  nextArc = (nextArc + 1) % ARCS;
  arc.x = from.x;
  arc.z = from.z;
  arc.length = length;
  arc.angle = Math.atan2(dx, dz);
  arc.life = ARC_LIFE;
}

function draw(mesh: THREE.InstancedMesh) {
  const i = mesh.count++;
  stamp.updateMatrix();
  mesh.setMatrixAt(i, stamp.matrix);
  mesh.setColorAt(i, color);
}

export function renderCombatEffects(scene: THREE.Scene, dt: number) {
  const reduced = isMotionReduced();
  const gain = areFlashesReduced() ? 0.24 : reduced ? 0.5 : 1;
  waveLayer.count = arcLayer.count = 0;
  stamp.rotation.y = 0;
  for (const w of waves) {
    if (w.life <= 0) continue;
    const left = w.life / w.ttl;
    const radius = w.radius * (reduced ? 1 : 1 - 0.95 * left * left);
    color.setHex(w.color).multiplyScalar(left * gain);
    stamp.position.set(w.x, 0.2, w.z);
    stamp.scale.set(radius, 1, radius);
    draw(waveLayer);
    w.life -= dt;
  }
  for (const arc of arcs) {
    if (arc.life <= 0) continue;
    color.setHex(0xfff4a3).multiplyScalar((gain * arc.life) / ARC_LIFE);
    stamp.position.set(arc.x, 0.58, arc.z);
    stamp.rotation.y = arc.angle;
    stamp.scale.set(Math.min(1, arc.length * 0.72), 1, arc.length);
    draw(arcLayer);
    arc.life -= dt;
  }
  root.visible = waveLayer.count + arcLayer.count > 0;
  if (!root.visible) return;
  if (root.parent !== scene) scene.add(root);
  for (const layer of layers) publishInstances(layer);
}

export function resetCombatEffects() {
  root.removeFromParent();
  for (const wave of waves) wave.life = 0;
  for (const arc of arcs) arc.life = 0;
  for (const layer of layers) layer.count = 0;
  nextWave = nextArc = 0;
}

// Hard ceiling on live particle entities — kill bursts at horde density would
// otherwise flood the ECS with debris faster than LifecycleSystem drains it.
const MAX_PARTICLE_ENTITIES = 1200;

/**
 * Spawn a burst of impact debris particles at a position (used by bullet hits
 * and enemy deaths).
 *
 * @param {THREE.Vector3} pos - world position of the impact
 * @param {THREE.Scene} _scene - the Three.js scene (unused, particles are instanced)
 * @param {string} [weaponId] - weapon id to determine particle shape/scale
 * @param {number} [color] - particle color override
 * @param {number} [count=5] - number of particles before quality scaling
 */
export function spawnImpactFX(
  pos: THREE.Vector3,
  _scene: THREE.Scene,
  weaponId?: string,
  color?: number,
  count: number = 5,
) {
  if (world.count('isParticle') >= MAX_PARTICLE_ENTITIES) return;
  const finalColor = color ?? (weaponId ? WEAPONS[weaponId]?.color : 0xff0055) ?? 0xff0055;

  // Cosmetic debris count scales with the graphics quality tier
  const scaledCount = scaleParticleCount(count);
  for (let i = 0; i < scaledCount; i++) {
    // Determine scale & shape based on weapon
    let particleScale = 1.0;
    if (weaponId === 'monowire_lash' || weaponId === 'nanofiber_guillotine') {
      particleScale = 1.4;
    } else if (weaponId === 'smart_rail_needles' || weaponId === 'magnetic_railstorm') {
      particleScale = 0.55;
    } else if (weaponId === 'cryo_foam_disperser' || weaponId === 'thermal_collapse') {
      particleScale = 1.35;
    }

    let scaleX = particleScale;
    let scaleY = particleScale;
    let scaleZ = particleScale;

    if (weaponId === 'monowire_lash' || weaponId === 'nanofiber_guillotine') {
      scaleX = 0.03 * particleScale;
      scaleY = 0.03 * particleScale;
      scaleZ = 0.3 * particleScale;
    }

    const vel = new THREE.Vector3(
      (Math.random() - 0.5) * (weaponId ? 18 : 15),
      Math.random() * 8 + 2,
      (Math.random() - 0.5) * (weaponId ? 18 : 15),
    );

    world.add({
      isParticle: true,
      isInstancedParticle: true,
      position: pos.clone(),
      velocity: vel,
      scaleX,
      scaleY,
      scaleZ,
      rotationX: 0,
      rotationZ: 0,
      lifeTimer: 0,
      maxLife: 0.22 + Math.random() * 0.15,
      // Randomized tumble so each shard spins differently
      spinX: (Math.random() - 0.5) * 20,
      spinZ: (Math.random() - 0.5) * 14,
      particleColor: finalColor,
    });
  }
}
