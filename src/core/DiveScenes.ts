// The breach decks are spacious, walkable discs. Gameplay owns every object
// inside the luminous boundary, including the three actual relay towers.
// Anything purely decorative belongs on the floor or outside the rim. Even a
// suspended object can hide the player from a top-down camera.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { BreachKind } from '../systems/BreachSystem';

/** Shared by the movement clamp and the containment ring. */
export const ARENA_R = 22;
const TAU = Math.PI * 2;
const BACKGROUND = 0x050916;

export const THEME = {
  depot: { accent: 0xffae3a, face: '#30212a' },
  armory: { accent: 0xff6a3d, face: '#361d2a' },
  bank: { accent: 0xffe454, face: '#292531' },
  relay: { accent: 0x6afff0, face: '#0a2938' },
  substation: { accent: 0xa2ff72, face: '#142c2a' },
  stashden: { accent: 0xd094ff, face: '#26183d' },
} satisfies Record<BreachKind, { accent: number; face: string }>;

function ink(canvas: HTMLCanvasElement) {
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

/** Bake the floor in world units. Short, low-contrast traces distinguish
 * navigation marks from the luminous objectives and red damage circles. */
function deck(kind: BreachKind, low: boolean) {
  const t = THEME[kind];
  const glow = '#' + t.accent.toString(16).padStart(6, '0');
  const canvas = document.createElement('canvas');
  const size = low ? 768 : 1536;
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d')!;
  c.translate(size / 2, size / 2);
  c.scale(size / 64, size / 64);
  function rect(x: number, y: number, w: number, h: number, color: string) {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  }
  function stroke(color: string, w: number) {
    c.strokeStyle = color;
    c.lineWidth = w;
    c.stroke();
  }
  function line(color: string, w: number, ...pts: number[]) {
    c.beginPath();
    c.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]);
    stroke(color, w);
  }
  function arc(radius: number, w: number, color: string, a = 0, b = TAU) {
    c.beginPath();
    c.arc(0, 0, radius, a, b);
    stroke(color, w);
  }

  // Radial falloff into the void beyond the edge. Emission is baked in,
  // because a dive renders directly even on the highest quality preset.
  const face = c.createRadialGradient(0, 0, 0, 0, 0, 31);
  face.addColorStop(0, '#121c31');
  face.addColorStop(0.45, '#0b1326');
  face.addColorStop(0.7, t.face);
  face.addColorStop(0.72, '#0c1020');
  face.addColorStop(0.87, '#10172e');
  face.addColorStop(1, '#050916');
  c.fillStyle = face;
  c.fillRect(-32, -32, 64, 64);
  arc(26, 4.1, '#0d1022');
  arc(23.72, 0.1, '#40465d');
  arc(25.85, 0.09, glow + '64');
  arc(28, 0.2, '#1a223a');
  c.save();
  c.beginPath();
  c.arc(0, 0, ARENA_R, 0, TAU);
  c.clip();
  // Square registration marks on an angled data grid.
  c.rotate(kind === 'stashden' ? Math.PI / 4 : Math.PI / 12);
  for (let i = -21; i <= 21; i += 3) {
    line('#33405d69', 0.055, i, -22, i, 22);
    line('#33405d69', 0.055, -22, i, 22, i);
    for (let j = -21; j <= 21; j += 3) {
      if ((i + j) % 6 === 0) rect(i - 0.075, j - 0.075, 0.15, 0.15, glow + '45');
    }
  }
  c.restore();

  for (let i = 0; i < 24; i++) {
    c.save();
    c.rotate((i * TAU) / 24);
    const strong = i % 3 === 0;
    // Riveted trim, brackets and inlaid approach arrows just inside the rim.
    arc(20.8, 1.42, '#080f22b4', -0.123, 0.123);
    arc(20.03, 0.065, glow + '56', -0.119, 0.119);
    arc(21.48, 0.06, '#8f9bb872', -0.125, 0.125);
    for (const y of [-2.15, 2.15]) rect(20.54, y - 0.08, 0.16, 0.16, '#79859a96');
    if (strong) {
      for (const off of [-0.27, 0.27])
        line(glow + '8e', 0.15, 21.02 + off, -0.64, 20.51 + off, 0, 21.02 + off, 0.64);
      for (const s of [-1, 1]) {
        const r = i % 2 === 0 ? 12 : 15;
        line(glow + '35', 0.08, 19.96, s * 0.85, r + 2, s * 0.85, r, s * 2.85, r - 3, s * 2.85);
        rect(r - 3.1, s * 2.85 - 0.11, 0.22, 0.22, glow + '63');
      }
    } else {
      for (let j = -3; j <= 3; j++)
        line('#42496197', 0.095, 20.44, j * 0.31, 21.04, j * 0.31 + 0.19);
    }
    arc(23.08, 0.76, '#1d2841', -0.123, 0.123);
    arc(23.04, 0.09, glow + 'ac', -0.086, 0.086);
    line('#252e46', 0.14, 23.5, 0, 29, 0, 30.2, 1.2);
    line(glow + '47', 0.09, 26.4, 0, 28.95, 0);
    c.restore();
  }

  // The centre plate sits under the live hold meter. Each station has a
  // different routing pattern, keyed to the actual objective layout.
  const spokes = { armory: 8, depot: 4, bank: 12, relay: 3, substation: 6, stashden: 5 }[kind];
  for (let i = 0; i < spokes; i++) {
    c.save();
    c.rotate(Math.PI / 2 + (i * TAU) / spokes);
    const long = kind === 'relay' || kind === 'armory' || kind === 'substation';
    const length = long ? 12.9 : kind === 'bank' ? 7.6 : 9;
    line('#050b1e9e', 0.66, 3.6, 0, length, 0);
    line(glow + '42', 0.09, 3.6, 0, length, 0);
    line('#414b688c', 0.08, 3.65, 0.34, length + 0.64, 0.34);
    arc(4.2, 0.11, glow + '72', -0.14, 0.14);
    if (kind === 'relay') {
      c.translate(13, 0);
      arc(2.67, 0.72, '#050e22');
      for (let k = 0; k < 8; k++) {
        const a = (k * TAU) / 8;
        arc(2.64, 0.14, glow + '87', a + 0.08, a + 0.51);
      }
    } else if (kind === 'depot' || kind === 'armory') {
      for (const x of [5.9, 6.4]) line(glow + '55', 0.13, x - 0.34, -0.58, x, 0.0, x - 0.34, 0.58);
    }
    c.restore();
  }
  if (kind === 'bank') for (const r of [7.7, 10.9, 14.1]) arc(r, 0.07, glow + '39');
  if (kind === 'stashden') {
    for (let i = 0; i < 5; i++) {
      const a = (TAU * i) / 5;
      line(
        glow + '40',
        0.09,
        -Math.sin(a) * 9,
        Math.cos(a) * 9,
        -Math.sin(a + TAU * 0.4) * 9,
        Math.cos(a + TAU * 0.4) * 9,
      );
    }
  }
  arc(1.85, 3.7, '#0a1021');
  arc(3.66, 0.1, '#434863');
  arc(3.43, 0.15, glow + '53');
  for (let i = 0; i < 32; i++) {
    const a = (i * TAU) / 32;
    arc(3.11, i % 4 === 0 ? 0.43 : 0.17, glow + '76', a, a + 0.065);
  }
  if (kind === 'substation') line(glow + '8e', 0.24, 0.5, -1.6, -0.73, 0, 0.7, 0, -0.5, 1.6);
  else {
    c.rotate(Math.PI / 4);
    for (const r of [0.83, 1.14]) {
      c.beginPath();
      c.rect(-r, -r, r * 2, r * 2);
      stroke(glow + '46', 0.085);
    }
  }

  // The thick line is the hard movement bound. Finish with a low-contrast
  // halo so thin panels never turn into a second apparent boundary.
  for (const [w, a] of [
    [2.1, '0e'],
    [1.1, '1b'],
    [0.57, '38'],
    [0.19, 'fa'],
  ] as const)
    arc(ARENA_R, w, glow + a);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(64, 64),
    new THREE.MeshBasicMaterial({ map: ink(canvas), toneMapped: false }),
  );
  floor.name = 'dive-deck';
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.02;
  return floor;
}

/** Batch a small model with baked face lighting. One draw per moving part
 * regardless of how many plates or illuminated strips form its silhouette. */
export function assembly(tint: number) {
  const parts: THREE.BufferGeometry[] = [];
  function part(
    g: THREE.BufferGeometry,
    x: number,
    y: number,
    z: number,
    color: THREE.ColorRepresentation,
    angle = 0,
  ) {
    g.translate(x, y, z);
    if (angle) g.rotateY(angle);
    const normal = g.getAttribute('normal');
    const base = new THREE.Color(color);
    const rgb = [];
    for (let i = 0; i < normal.count; i++) {
      const k =
        color === tint
          ? 1
          : 0.54 + 0.46 * normal.getY(i) - 0.25 * normal.getX(i) + 0.15 * normal.getZ(i);
      rgb.push(base.r * k, base.g * k, base.b * k);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
    g.deleteAttribute('uv');
    g.deleteAttribute('normal');
    parts.push(g);
  }
  function box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: THREE.ColorRepresentation,
    a = 0,
  ) {
    part(new THREE.BoxGeometry(w, h, d), x, y, z, color, a);
  }
  function drum(
    x: number,
    y: number,
    z: number,
    r: number,
    h: number,
    color: THREE.ColorRepresentation,
    top = r,
  ) {
    part(new THREE.CylinderGeometry(top, r, h, 8), x, y, z, color);
  }

  function bake() {
    const merged = mergeGeometries(parts);
    for (const g of parts) g.dispose();
    return merged;
  }
  return { box, drum, bake };
}

/** Build one 45° segment and instance it eight times. Low housings and
 * panels keep the edge readable even when moving along the southern wall.
 * Per-vertex shading replaces the old forest of intersecting wireframes. */
function rim(kind: BreachKind) {
  const tint = THEME[kind].accent;
  const edge = new THREE.Color(tint).lerp(new THREE.Color(0x6e88c1), 0.55).multiplyScalar(0.45);
  const metal = 0x29344e;
  const dark = 0x0d1428;
  const cap = 0x5f7293;
  const { box, drum, bake } = assembly(tint);
  for (const a of [-Math.PI / 12, 0, Math.PI / 12]) {
    box(0, 0.21, 23.23, 1.08, 0.42, 0.85, dark, a);
    box(0, 0.46, 23.23, 0.84, 0.12, 0.76, edge, a);
    box(0, 0.56, 23.08, 0.61, 0.09, 0.19, tint, a);
  }
  box(0, 0.22, 25.95, 5.6, 0.44, 3.43, dark);
  box(0, 0.52, 25.95, 5.5, 0.16, 3.32, metal);
  for (const s of [-1, 1]) {
    box(s * 2.37, 0.81, 25.95, 0.52, 0.48, 3.6, edge);
    box(s * 2.37, 1.1, 25.15, 0.22, 0.1, 0.95, tint);
    box(s * 2.37, 1.1, 26.43, 0.22, 0.1, 0.47, dark);
  }
  if (kind === 'depot') {
    for (const s of [-1, 1]) {
      const y = s === -1 ? 1.8 : 2.75;
      box(s, y / 2 + 0.3, 26, 1.86, y - 0.6, 2.31, edge);
      box(s, y, 26, 1.55, 0.12, 1.89, metal);
      for (const x of [-0.61, 0.61]) box(s + x, y + 0.09, 26, 0.16, 0.1, 2.3, cap);
      box(s, y + 0.105, 25.65, 0.76, 0.12, 0.23, tint);
    }
  } else if (kind === 'armory') {
    for (let i = -2; i <= 2; i++) {
      const x = i * 0.73;
      drum(x, 1.22, 26, 0.34, 1.24, cap);
      drum(x, 1.91, 26, 0.34, 0.14, tint);
      drum(x, 2.27, 26, 0.34, 0.58, edge, 0.1);
      box(x, 0.74, 25.03, 0.37, 0.28, 0.32, edge);
    }
  } else if (kind === 'bank') {
    drum(0, 0.97, 26, 1.66, 0.9, cap, 1.53);
    drum(0, 1.47, 26, 1.35, 0.1, dark);
    drum(0, 1.58, 26, 1.04, 0.12, edge);
    for (const s of [-1, 1]) box(0, 1.69, 26 + s * 0.39, 1.07, 0.13, 0.23, tint);
    box(0, 1.73, 26, 0.31, 0.2, 1.39, cap);
  } else if (kind === 'relay') {
    drum(0, 1.15, 26, 0.9, 1.1, cap, 0.49);
    drum(0, 1.98, 26, 0.77, 0.55, edge, 1.74);
    drum(0, 2.27, 26, 1.53, 0.09, dark);
    drum(0, 2.33, 26, 1.22, 0.1, tint);
    drum(0, 2.4, 26, 1.09, 0.1, metal);
    drum(0, 2.92, 26, 0.32, 1.04, cap, 0.11);
    drum(0, 3.5, 26, 0.22, 0.24, tint);
  } else if (kind === 'substation') {
    for (const x of [-1.19, 1.19]) {
      drum(x, 1.45, 26, 0.66, 1.65, edge);
      drum(x, 2.31, 26, 0.5, 0.21, tint);
    }
    for (let i = -2; i <= 2; i++) box(0, 1.44, 26 + i * 0.45, 1.08, 1.71, 0.23, cap);
  } else {
    drum(0, 0.79, 26, 1.66, 0.39, edge);
    drum(0, 1.02, 26, 1.44, 0.14, dark);
    for (const x of [-1, 0, 1]) {
      const r = x === 0 ? 0.73 : 0.38;
      drum(x, 1.1 + r * 0.7, 26, 0, r * 1.4, edge, r);
      drum(x, 1.1 + r * 2.2, 26, r, r * 1.6, tint, 0);
    }
  }
  const geometry = bake();
  const bank = new THREE.InstancedMesh(
    geometry,
    new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    8,
  );
  bank.name = 'dive-rim';
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < 8; i++) bank.setMatrixAt(i, matrix.makeRotationY((i * TAU) / 8));
  return bank;
}

function locator() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const c = canvas.getContext('2d')!;
  const shade = c.createRadialGradient(64, 64, 14, 64, 64, 64);
  shade.addColorStop(0, '#020714e0');
  shade.addColorStop(0.6, '#040a1790');
  shade.addColorStop(1, '#040a1700');
  c.fillStyle = shade;
  c.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 4; i++) {
    const a = (i * TAU) / 4 + TAU / 8;
    c.beginPath();
    c.arc(64, 64, 48, a - 0.31, a + 0.31);
    c.lineWidth = 8;
    c.strokeStyle = '#030b1d';
    c.stroke();
    c.lineWidth = 4;
    c.strokeStyle = '#76f6ff';
    c.stroke();
  }
  const pilot = new THREE.Mesh(
    new THREE.PlaneGeometry(3.65, 3.65),
    new THREE.MeshBasicMaterial({
      map: ink(canvas),
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  pilot.name = 'dive-pilot';
  pilot.rotation.x = -Math.PI / 2;
  pilot.renderOrder = 9;
  return pilot;
}

/** A small chevron beside the ship shows the bearing to the next objective,
 * even if it sits beyond the screen. A dark border separates it from ICE. */
function pointer() {
  const geom = new THREE.BufferGeometry();
  const points = [];
  const colors = [];
  for (const w of [1, 0.67]) {
    for (const s of [-1, 1]) {
      const rgb = w === 1 ? 0 : 1;
      for (const [x, z] of [
        [0, 0.42],
        [s * 0.52, -0.33],
        [0, -0.09],
      ]) {
        points.push(w * x, 0, w * z);
        colors.push(rgb, rgb, rgb);
      }
    }
  }
  geom.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const arrow = new THREE.Mesh(
    geom,
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      toneMapped: false,
    }),
  );
  arrow.renderOrder = 10;
  arrow.name = 'dive-bearing';
  return arrow;
}

export function buildDiveSceneFor(kind: BreachKind, low = false) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BACKGROUND);
  const pilot = locator();
  const arrow = pointer();
  const meshes = [deck(kind, low), rim(kind), pilot, arrow];
  scene.add(...meshes);
  return { scene, meshes, pilot, arrow };
}

export type DiveScene = ReturnType<typeof buildDiveSceneFor>;

/** Only the four scene-owned meshes are released here. The fighter returns
 * to the arena, and hazards, markers and ICE own their separate resources. */
export function disposeDiveScene({ scene, meshes }: DiveScene) {
  for (const obj of meshes) {
    scene.remove(obj);
    if (obj instanceof THREE.InstancedMesh) obj.dispose();
    obj.geometry.dispose();
    obj.material.map?.dispose();
    obj.material.dispose();
  }
  meshes.length = 0;
}
