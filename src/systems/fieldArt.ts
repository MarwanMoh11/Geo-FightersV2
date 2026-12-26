import {
  CircleGeometry,
  Color,
  CylinderGeometry,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  MeshBasicMaterial,
  Object3D,
  OctahedronGeometry,
  RingGeometry,
  type BufferGeometry,
  type Scene,
} from 'three';
import { areFlashesReduced, isMotionReduced } from '../core/SettingsManager';
import { publishInstances } from '../core/instances';
import { activeFields, FIELD_LIMIT, type FieldKind } from './weaponFields';

const colors: Record<FieldKind, number> = {
  orbital_kill_ping: 0xffe57b,
  saturation_strike: 0x56ffe5,
  memory_leak: 0xb47afd,
  heap_overflow: 0xec6aff,
  cryo_foam_disperser: 0x4ec6ff,
  thermal_collapse: 0x89f7ff,
  event_horizon: 0xb082ff,
  fission_lattice: 0x82fdd8,
  shatter: 0xd5fcff,
  caustic_pool: 0x97ed4f,
  neural_cascade: 0xe3c4ff,
};
const stamp = new Object3D(),
  tint = new Color();
const root = new Group();
root.name = 'weapon-fields';
function layer(name: string, geometry: BufferGeometry, count: number, opacity = 1) {
  const material = new MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity,
    depthWrite: false,
  });
  // Normal blending keeps simultaneous fields from burning through to
  // white. Enemy warnings and hostile bullets have a higher render order.
  const mesh = new InstancedMesh(geometry, material, count);
  mesh.name = name;
  mesh.count = 0;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2 + root.children.length * 0.4;
  root.add(mesh);
  return mesh;
}

/** A broken line at the true outer radius reads differently from the solid
 * red arena hazards. Remove every third segment from one shared annulus. */
function rangeTicks() {
  const rim = new RingGeometry(0.977, 1, 72).rotateX(-Math.PI / 2);
  const index = rim.getIndex()!;
  const ticks: number[] = [];
  for (let i = 0; i < index.count; i += 18) {
    for (let j = 0; j < 12; j++) ticks.push(index.getX(i + j));
  }
  return rim.setIndex(ticks);
}

const wash = layer('field-fill', new CircleGeometry(1, 32).rotateX(-Math.PI / 2), FIELD_LIMIT);
const ring = layer('field-range', rangeTicks(), FIELD_LIMIT);
const mark = layer(
  'field-lock',
  new RingGeometry(0.88, 1, 8, 1, 0, Math.PI * 0.24).rotateX(-Math.PI / 2),
  FIELD_LIMIT * 4,
);
const shaft = layer('field-beam', new CylinderGeometry(0.24, 1, 1, 8, 1, true), FIELD_LIMIT);
const crystal = layer('field-crystal', new OctahedronGeometry(1), FIELD_LIMIT, 0.94);
const layers = [wash, ring, mark, shaft, crystal];

function draw(mesh: InstancedMesh, x: number, y: number, z: number, r: number, h = r, angle = 0) {
  const i = mesh.count++;
  stamp.position.set(x, y, z);
  stamp.rotation.y = angle;
  stamp.scale.set(r, h, r);
  stamp.updateMatrix();
  mesh.setMatrixAt(i, stamp.matrix);
  mesh.setColorAt(i, tint);
}
export function hideFieldArt() {
  root.visible = false;
  root.removeFromParent();
}

/** At most five draws even with dozens of overlapping areas. No per-cast
 * materials or lights. Gold and mint reticles distinguish friendly fire from red
 * arena warnings. Radius and timing use the same values as hit resolution. */
export function renderFields(scene: Scene) {
  if (!activeFields.length) {
    root.visible = false;
    return;
  }
  if (root.parent !== scene) scene.add(root);
  root.visible = true;
  for (const layer of layers) layer.count = 0;
  const reduced = isMotionReduced() || areFlashesReduced();
  // At most 96 fields can be stacked. Quiet the broad surfaces first so
  // neither the pilots nor the red strike countdown disappear under them.
  const gain = Math.max(0.46, 1 / (1 + Math.max(0, activeFields.length - 4) * 0.055));
  wash.material.opacity = gain * (reduced ? 0.026 : 0.06);
  ring.material.opacity = gain * (reduced ? 0.39 : 0.56);
  mark.material.opacity = (0.5 + 0.5 * gain) * (reduced ? 0.59 : 0.84);
  shaft.material.opacity = reduced ? 0.36 : 0.64;
  for (const f of activeFields) {
    const { x, z } = f.position;
    const age = f.age,
      r = f.radius;
    const t = age / f.duration;
    const sky = f.kind === 'orbital_kill_ping' || f.kind === 'saturation_strike';
    const mine = f.kind === 'fission_lattice';
    const fade = Math.min(1, (f.duration - age) * 5);
    tint.setHex(colors[f.kind]).multiplyScalar(0.38 + 0.62 * fade);
    if (sky) {
      draw(ring, x, 0.09, z, r);
      const aim = Math.min(1.65, r * 0.54);
      if (age < f.delay && !f.spent) {
        // Only the compact sight closes in, leaving the hit boundary still.
        const lock = reduced ? aim : aim * (1 - 0.59 * (age / f.delay));
        for (let i = 0; i < 4; i++)
          draw(mark, x, 0.11, z, lock, 1, (Math.PI * i) / 2 + Math.PI * 0.13);
      } else {
        const phase = Math.min(1, Math.max(0, (age - f.delay) / 0.24));
        const height = reduced ? 1 : 9 * (1 - phase * 0.6);
        const width = reduced ? 0.24 : 0.1 + aim * 0.26 * (1 - phase);
        draw(shaft, x, 0.22 + height / 2, z, width, height);
        draw(wash, x, 0.12, z, aim);
      }
    } else if (mine && !f.spent) {
      draw(crystal, x, 0.48, z, 0.38, 0.55, reduced ? 0 : age * 2.2);
      draw(ring, x, 0.1, z, Math.min(1.5, r * 0.47));
    } else if (f.delay > 0 || f.spent) {
      const burst = f.spent || age >= f.delay;
      draw(ring, x, 0.14, z, reduced ? r : r * (burst ? 0.46 + t * 0.54 : 0.8 - 0.45 * t));
      if (burst) draw(wash, x, 0.1, z, r);
    } else {
      draw(wash, x, 0.105, z, r);
      draw(ring, x, 0.115, z, r);
      const gravity = f.kind === 'event_horizon';
      if (gravity) draw(crystal, x, 0.62, z, 0.62, 0.84, reduced ? 0 : age * 2);
      const radial = gravity && !reduced ? 1 - ((age * 1.8) % 1) : 0.68;
      for (let i = 0; i < 3; i++)
        draw(
          mark,
          x,
          0.13,
          z,
          Math.min(2.4, r) * radial,
          1,
          (2 * Math.PI * i) / 3 + (reduced ? 0 : age * (gravity ? 2.2 : 0.4)),
        );
    }
  }
  for (const layer of layers) publishInstances(layer);
}
