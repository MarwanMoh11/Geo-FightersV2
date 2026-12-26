import { areFlashesReduced } from '../core/SettingsManager';
import { STRIKE_DELAY, STRIKE_FADE, STRIKE_RADIUS, type Strike } from './strikes';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TRAIN_HALF_LENGTH, TRACK_HALF_WIDTH } from './eventSites';

/** Small number of short-lived objective meshes. Geometry and materials are
 * private to each group, so teardown is safe on expiry, quit and host change. */
export function removeSignal(group?: THREE.Object3D | null) {
  if (!group) return;
  group.removeFromParent();
  const used = new Set<THREE.Material>();
  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.geometry.dispose();
    for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) used.add(mat);
  });
  for (const mat of used) mat.dispose();
}

export function beacon(scene: THREE.Scene, x: number, z: number, color: number) {
  const group = new THREE.Group();
  const base = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.72, 1.85, 48), base);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.1;
  ring.renderOrder = 5;
  const ray = base.clone();
  ray.opacity = 0.19;
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.65, 7, 8, 1, true), ray);
  tower.position.y = 3.5;
  const diamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.65), base);
  diamond.position.y = 1.2;
  group.add(ring, tower, diamond);
  group.position.set(x, 0, z);
  scene.add(group);
  return group;
}

/** Three articulated cars with a tapered nose, slatted roof, illuminated
 * windows and trailing exhaust. Batched by material into four draws. */
export function maglev(scene: THREE.Scene) {
  const root = new THREE.Group();
  const batches: THREE.BufferGeometry[][] = [[], [], [], []];
  const box = (
    batch: number,
    x: number,
    y: number,
    z: number,
    l: number,
    h: number,
    w: number,
    angle = 0,
  ) => {
    batches[batch].push(new THREE.BoxGeometry(l, h, w).rotateY(angle).translate(x, y, z));
  };
  const half = TRACK_HALF_WIDTH - 0.35;
  for (let car = -1; car <= 1; car++) {
    const x = car * 9.2;
    box(0, x, 1, 0, 8.9, 1.65, half * 2);
    box(1, x, 1.88, 0, 8.6, 0.22, half * 2 - 0.18);
    box(0, x, 2.05, 0, 7.8, 0.23, half * 1.45);
    box(2, x, 2.19, 0, 7.7, 0.08, 0.15);
    for (const side of [-1, 1]) {
      box(2, x, 1.1, side * half, 8.6, 0.28, 0.16);
      box(2, x, 2.04, side * (half - 0.42), 8.55, 0.09, 0.14);
      box(3, x - 4.15, 1.2, side * (half - 0.18), 0.24, 1.55, 0.44);
      for (let i = 0; i < 8; i++)
        box(1, x - 3.45 + i * 0.94, 2.18, side * 1.12, 0.6, 0.07, 1.28, -side * 0.16);
    }
  }
  const nose = TRAIN_HALF_LENGTH - 0.38;
  box(2, nose, 1.15, 0, 0.52, 1.25, half * 1.65);
  for (const side of [-1, 1]) {
    box(1, nose - 0.35, 1.1, side * 1.95, 1.75, 1.8, 1.1, side * 0.52);
    box(3, -15.6, 1.05, side * 1.88, 6, 0.25, 0.23);
    box(2, -17.4, 1.4, side * 2.35, 8, 0.1, 0.11);
  }
  const materials = [
    new THREE.MeshStandardMaterial({ color: 0x182945, metalness: 0.62, roughness: 0.26 }),
    new THREE.MeshStandardMaterial({ color: 0x486692, metalness: 0.45, roughness: 0.4 }),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0x5afaff).multiplyScalar(1.65) }),
    new THREE.MeshBasicMaterial({ color: 0xff366d }),
  ];
  batches.forEach((items, i) => {
    root.add(new THREE.Mesh(mergeGeometries(items), materials[i]));
    items.forEach((g) => g.dispose());
  });
  root.visible = false;
  scene.add(root);
  return root;
}

/** Each reticle has a fixed boundary, a shrinking clock ring, and an impact
 * column. Clock progress is derived from the authoritative arena clock. */
export function strikeField(scene: THREE.Scene, marks: Strike[]) {
  const field = new THREE.Group();
  field.name = 'orbital-strikes';
  const hot = new THREE.MeshBasicMaterial({
    color: 0xff4675,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const tint = hot.clone(),
    clock = hot.clone(),
    flash = hot.clone();
  clock.color.set(0xffc3ad);
  flash.color.set(0xff739c);
  tint.opacity = 0.17;
  flash.opacity = 0;
  for (const mark of marks) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(STRIKE_RADIUS - 0.17, STRIKE_RADIUS, 64),
      hot,
    );
    const disk = new THREE.Mesh(new THREE.CircleGeometry(STRIKE_RADIUS, 64), tint);
    const sweep = new THREE.Mesh(
      new THREE.RingGeometry(STRIKE_RADIUS - 0.12, STRIKE_RADIUS, 64),
      clock,
    );
    const column = new THREE.Mesh(
      new THREE.CylinderGeometry(STRIKE_RADIUS * 0.85, STRIKE_RADIUS, 14, 48, 1, true),
      flash,
    );
    const ticks = [];
    for (let i = 0; i < 12; i++) {
      const size = i % 3 === 0 ? 1 : 0.43;
      ticks.push(
        new THREE.PlaneGeometry(0.16, size)
          .translate(0, STRIKE_RADIUS - size / 2, 0)
          .rotateZ((i * Math.PI) / 6),
      );
    }
    const reticle = new THREE.Mesh(mergeGeometries(ticks), hot);
    ticks.forEach((g) => g.dispose());
    for (const mesh of [disk, ring, reticle, sweep]) {
      mesh.rotation.x = -Math.PI / 2;
      mesh.renderOrder = mesh === disk ? 5 : 6;
      mesh.position.set(mark.x, 0.095, mark.z);
    }
    column.position.set(mark.x, 7, mark.z);
    column.visible = false;
    field.add(disk, ring, reticle, sweep, column);
  }
  scene.add(field);
  return field;
}

export function animateStrikes(field: THREE.Group, age: number) {
  const remaining = Math.max(0, 1 - age / STRIKE_DELAY);
  const fade = Math.max(0, 1 - (age - STRIKE_DELAY) / STRIKE_FADE);
  for (let i = 0; i < field.children.length; i += 5) {
    const disk = field.children[i] as THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
    const ring = field.children[i + 1] as THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
    const sweep = field.children[i + 3];
    const column = field.children[i + 4] as THREE.Mesh<
      THREE.CylinderGeometry,
      THREE.MeshBasicMaterial
    >;
    sweep.visible = remaining > 0;
    sweep.scale.setScalar(remaining);
    column.visible = !remaining && fade > 0;
    column.scale.set(1, Math.max(0.01, fade), 1);
    column.position.y = 7 * fade;
    column.material.opacity = (areFlashesReduced() ? 0.22 : 0.56) * fade * fade;
    disk.material.opacity = remaining
      ? 0.16 + 0.17 * (1 - remaining)
      : (areFlashesReduced() ? 0.3 : 0.61) * fade;
    ring.material.opacity = Math.min(1, fade);
  }
}
