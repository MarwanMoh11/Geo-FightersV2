import * as THREE from 'three';

// One baked mesh per collectible. The fixed roster shares GPU buffers
// across arena drops, network mirrors and rematches. A spawn owns just
// its transform, so collecting it never disposes another item's resources.
const paint = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false });
const cache = new Map<string, THREE.BufferGeometry>();
const ink = 0x08142a;
const TAU = Math.PI * 2;

type Point = [number, number];
type Rarity = 'common' | 'uncommon' | 'rare' | 'epic';
const cases: Record<Rarity, [number, number, number]> = {
  common: [0xb8d2e8, 0x4ff8ff, 1],
  uncommon: [0x389bff, 0xafffff, 2],
  rare: [0xc16aff, 0xffd3ff, 3],
  epic: [0xffb82e, 0xfff8b0, 5],
};

function arc(x: number, z: number, r: number, n = 16, start = 0, step = TAU / n): Point[] {
  return Array.from({ length: n }, (_, i) => [
    x + r * Math.cos(start + i * step),
    z + r * Math.sin(start + i * step),
  ]);
}

/** Draw raised badges in deck coordinates (X right, Z down). Keep contrast
 * and edge glints at low resolution without lights or extra glow passes. */
class Model {
  private readonly vertices: number[] = [];
  private readonly colors: number[] = [];

  private add(g: THREE.BufferGeometry, color: number) {
    const p = g.getAttribute('position'),
      n = g.getAttribute('normal');
    const base = new THREE.Color(color);
    for (let i = 0; i < (g.index?.count ?? p.count); i++) {
      const j = g.index ? g.index.getX(i) : i;
      const k = Math.max(0.15, 0.49 + 0.61 * n.getY(j) - 0.28 * n.getX(j) + 0.13 * n.getZ(j));
      this.vertices.push(p.getX(j), p.getY(j), p.getZ(j));
      this.colors.push(base.r * k, base.g * k, base.b * k);
    }
    g.dispose();
  }

  box(color: number, x: number, y: number, z: number, w: number, h: number, d: number) {
    this.add(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);
  }

  plate(color: number, bottom: number, top: number, points: Point[], hole?: Point[]) {
    const path = ([x, z]: Point) => new THREE.Vector2(x, -z);
    const shape = new THREE.Shape(points.map(path));
    if (hole) shape.holes.push(new THREE.Path(hole.map(path)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: top - bottom, bevelEnabled: false });
    this.add(g.rotateX(-Math.PI / 2).translate(0, bottom, 0), color);
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.vertices, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    // Keep every silhouette inside a 1.6-unit footprint, centred on the
    // same pivot that arena bobbing and pickup tests use.
    g.center();
    const { x, z } = g.boundingBox!.getSize(new THREE.Vector3());
    const scale = Math.min(1, 1.6 / Math.max(x, z));
    return g.scale(scale, 1, scale);
  }
}

function collectible(name: string, build: (m: Model) => void) {
  let geo = cache.get(name);
  if (!geo) {
    const model = new Model();
    build(model);
    geo = model.geometry();
    cache.set(name, geo);
  }
  const group = new THREE.Group();
  group.name = name;
  group.add(new THREE.Mesh(geo, paint));
  return group;
}

function beveled(w: number, d: number, cut: number): Point[] {
  return [
    [-w + cut, -d],
    [w - cut, -d],
    [w, -d + cut],
    [w, d - cut],
    [w - cut, d],
    [-w + cut, d],
    [-w, d - cut],
    [-w, -d + cut],
  ];
}

export function chestArt(rarity: Rarity): THREE.Group {
  if (!Object.hasOwn(cases, rarity)) rarity = 'common';
  return collectible('chest-' + rarity, (m) => {
    const [trim, light, pips] = cases[rarity];
    // Dark seam between the case and its lid. The two heavy straps, inset
    // face and luminous diamond clasp stay recognizable at any yaw.
    m.plate(ink, -0.3, 0.16, beveled(0.65, 0.46, 0.1));
    m.plate(trim, -0.24, 0.02, beveled(0.66, 0.47, 0.11));
    m.plate(trim, 0.09, 0.25, beveled(0.65, 0.46, 0.1));
    const panel = new THREE.Color(trim).multiplyScalar(0.105).getHex();
    m.plate(panel, 0.25, 0.268, beveled(0.402, 0.347, 0.067));
    for (const x of [-0.492, 0.492]) {
      m.box(ink, x, 0, 0, 0.224, 0.615, 0.98);
      m.box(trim, x, 0.025, 0, 0.172, 0.65, 1);
      m.box(light, x, 0.36, -0.275, 0.168, 0.026, 0.23);
    }
    m.plate(trim, 0.27, 0.31, [
      [0, -0.32],
      [0.299, -0.063],
      [0, 0.198],
      [-0.299, -0.063],
    ]);
    m.plate(light, 0.31, 0.353, [
      [0, -0.23],
      [0.191, -0.063],
      [0, 0.1],
      [-0.191, -0.063],
    ]);
    for (let i = 0; i < pips; i++)
      m.box(light, (i - (pips - 1) / 2) * 0.125, 0.291, 0.294, 0.077, 0.045, 0.093);
    m.box(ink, 0, 0.07, 0.463, 0.284, 0.33, 0.103);
    m.box(light, 0, 0.085, 0.53, 0.145, 0.155, 0.04);
  });
}

function medkit(m: Model) {
  function plus(r: number, a: number): Point[] {
    return [
      [-a, -r],
      [a, -r],
      [a, -a],
      [r, -a],
      [r, a],
      [a, a],
      [a, r],
      [-a, r],
      [-a, a],
      [-r, a],
      [-r, -a],
      [-a, -a],
    ];
  }
  m.plate(ink, -0.2, 0.025, plus(0.782, 0.345));
  m.plate(0x4dff88, 0.025, 0.16, plus(0.716, 0.286));
  m.plate(0xe6fff1, 0.16, 0.184, plus(0.54, 0.135));
}

function magnet(m: Model) {
  function shoe(r: number, inner: number): Point[] {
    return [
      [r, -0.64],
      ...arc(0, 0.033, r, 13, 0, Math.PI / 12),
      [-r, -0.64],
      [-inner, -0.64],
      ...arc(0, 0.033, inner, 13, Math.PI, -Math.PI / 12),
      [inner, -0.64],
    ];
  }
  m.plate(ink, -0.2, 0.035, shoe(0.75, 0.178));
  m.plate(0x36e6ff, 0.035, 0.185, shoe(0.685, 0.266));
  for (const x of [-0.476, 0.476]) {
    m.box(ink, x, 0.196, -0.356, 0.434, 0.042, 0.043);
    m.box(0xf6ffff, x, 0.199, -0.537, 0.424, 0.063, 0.31);
  }
}

function key(m: Model) {
  // The large open eye and two teeth distinguish the key from currency.
  const face: Point[] = [
    [-0.26, -0.145],
    [0.944, -0.145],
    [0.944, 0.282],
    [0.748, 0.282],
    [0.748, 0.128],
    [0.6, 0.128],
    [0.6, 0.384],
    [0.375, 0.384],
    [0.375, 0.128],
    [-0.26, 0.128],
  ];
  const tilt = ([x, z]: Point): Point => [(x - z) * 0.707, (x + z) * 0.707];
  m.plate(
    ink,
    -0.19,
    0.015,
    face.map(([x, z]) => tilt([x * 1.04, z * 1.24])),
  );
  m.plate(ink, -0.19, 0.02, arc(-0.468, 0, 0.53).map(tilt), arc(-0.468, 0, 0.16).map(tilt));
  m.plate(0xffd75e, 0.02, 0.145, face.map(tilt));
  m.plate(0xffd75e, 0.02, 0.17, arc(-0.468, 0, 0.468).map(tilt), arc(-0.468, 0, 0.205).map(tilt));
  m.plate(0xfff9b8, 0.17, 0.203, arc(-0.468, 0, 0.352).map(tilt), arc(-0.468, 0, 0.267).map(tilt));
}

function bomb(m: Model) {
  const pink = 0xff3d77;
  m.plate(ink, -0.21, 0.02, arc(-0.117, 0.117, 0.678));
  m.plate(pink, 0.02, 0.128, arc(-0.117, 0.117, 0.627));
  m.plate(0x8d0f4a, 0.128, 0.152, arc(-0.117, 0.117, 0.466));
  m.plate(0xff7aab, 0.152, 0.181, arc(-0.232, 0.029, 0.299, 12));
  m.plate(0xffebf4, 0.181, 0.202, arc(-0.308, -0.077, 0.138, 10));
  m.plate(ink, 0.03, 0.185, [
    [0.065, -0.483],
    [0.313, -0.713],
    [0.662, -0.364],
    [0.426, -0.128],
  ]);
  m.plate(pink, 0.185, 0.207, [
    [0.186, -0.48],
    [0.33, -0.622],
    [0.561, -0.391],
    [0.404, -0.262],
  ]);
  m.plate(0xffe689, 0.207, 0.254, [
    [0.32, -0.706],
    [0.544, -0.67],
    [0.671, -0.883],
    [0.704, -0.648],
    [0.943, -0.537],
    [0.698, -0.512],
    [0.606, -0.28],
    [0.548, -0.496],
  ]);
}

const pickups = { medkit, magnet, key, bomb };

export function pickupArt(type: string): THREE.Group {
  const kind = Object.hasOwn(pickups, type) ? (type as keyof typeof pickups) : 'medkit';
  return collectible('pickup-' + kind, pickups[kind]);
}
