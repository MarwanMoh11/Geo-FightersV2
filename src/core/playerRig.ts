import * as THREE from 'three';
import { getCharacter } from './CharacterRegistry';

// Coordinates follow the hangar drawings. Up the drawing is the fighter's +Z
// nose. The cockpit is at the collider centre, with a roughly 0.8u wingspan
// on either side. Only the visual container is scaled by RenderSystem.
type Point = [number, number];
type Vertex = [number, number, number];
const UNIT = 1 / 220;
const INK = 0x07132b,
  STEEL = 0x374f73,
  SILVER = 0x97b5da,
  PEARL = 0xd5edff,
  WHITE = 0xf7ffff;

// One geometry for all panels on a rigid part. Baked facet colours preserve
// the dark seams and bright leading edges in low quality and in dive scenes.
const paint = new THREE.MeshBasicMaterial({
  vertexColors: true,
  fog: false,
  transparent: true,
  side: THREE.DoubleSide,
  forceSinglePass: true,
});

class Part {
  private positions: number[] = [];
  private colors: number[] = [];
  private color = new THREE.Color();
  private geometry?: THREE.BufferGeometry;

  readonly light: number;
  private readonly x: number;
  private readonly y: number;
  constructor(light: number, x = 0, y = 0) {
    this.light = light;
    this.x = x;
    this.y = y;
  }

  private tri(tint: number, a: Vertex, b: Vertex, c: Vertex) {
    this.color.setHex(tint);
    if (tint === this.light) this.color.multiplyScalar(1.3);
    for (const [x, y, h] of [a, b, c]) {
      this.positions.push((x - this.x) * UNIT, h * UNIT, (this.y - y) * UNIT);
      this.colors.push(this.color.r, this.color.g, this.color.b);
    }
  }

  // Closed plates have dark side walls. Markings and vents are thin
  // patches set a little above them. Concave wing cutouts use ear clipping.
  panel(tint: number, h: number, outline: Point[], depth = 0) {
    const top: Vertex[] = outline.map(([x, y]) => [x, y, h]);
    const tris =
      outline.length === 3
        ? [[0, 1, 2]]
        : THREE.ShapeUtils.triangulateShape(
            outline.map(([x, y]) => new THREE.Vector2(x, y)),
            [],
          );
    for (const [a, b, c] of tris) this.tri(tint, top[a], top[b], top[c]);
    if (!depth) return;
    const bottom: Vertex[] = outline.map(([x, y]) => [x, y, h - depth]);
    for (const [a, b, c] of tris) this.tri(INK, bottom[c], bottom[b], bottom[a]);
    for (let i = 0; i < top.length; i++) {
      const j = (i + 1) % top.length;
      const wall = outline[i][0] > outline[j][0] ? STEEL : INK;
      this.tri(wall, top[i], bottom[i], top[j]);
      this.tri(wall, top[j], bottom[i], bottom[j]);
    }
  }

  box(tint: number, h: number, x: number, y: number, w: number, d: number, depth = 0) {
    this.panel(
      tint,
      h,
      [
        [x - w / 2, y - d / 2],
        [x + w / 2, y - d / 2],
        [x + w / 2, y + d / 2],
        [x - w / 2, y + d / 2],
      ],
      depth,
    );
  }

  bevel(palette: number[], rim: number, peak: Vertex, outline: Point[]) {
    for (let i = 0; i < outline.length; i++) {
      this.tri(
        palette[i % palette.length],
        peak,
        [...outline[i], rim],
        [...outline[(i + 1) % outline.length], rim],
      );
    }
  }

  mesh(parent: THREE.Object3D, name: string, side = 1) {
    if (!this.geometry) {
      this.geometry = new THREE.BufferGeometry();
      this.geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
      this.geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    }
    const mesh = new THREE.Mesh(this.geometry, paint);
    mesh.name = name;
    mesh.position.set(side * this.x * UNIT, 0, -this.y * UNIT);
    mesh.scale.x = side;
    parent.add(mesh);
    return mesh;
  }

  pair(parent: THREE.Object3D, role: 'Wing' | 'Barrel') {
    this.mesh(parent, 'left' + role, -1);
    return this.mesh(parent, 'right' + role);
  }
}

function ellipse(rx: number, ry: number, segments: number): Point[] {
  return Array.from({ length: segments }, (_, i) => {
    const t = (i * 2 * Math.PI) / segments;
    return [Math.sin(t) * rx, -Math.cos(t) * ry];
  });
}

function group(parent: THREE.Object3D, name: string) {
  const child = new THREE.Group();
  child.name = name;
  parent.add(child);
  return child;
}

function ring(
  parent: THREE.Object3D,
  name: string,
  light: number,
  rx: number,
  ry: number,
  h: number,
  width = 4,
) {
  const p = new Part(light);
  const outer = ellipse(rx, ry, 32);
  const inner = ellipse(rx - width, ry - width, 32);
  for (let i = 0; i < 32; i++) {
    if (i % 8 === 0) continue;
    const next = (i + 1) % 32;
    p.panel(i % 8 === 1 ? WHITE : light, h, [outer[i], outer[next], inner[next], inner[i]]);
  }
  return p.mesh(parent, name);
}

type Nozzle = [x: number, y: number, scale: number];
function engines(parent: THREE.Group, hull: Part, left: Nozzle, right: Nozzle | null = left) {
  // Separate nested plumes share the render system's speed, boost and death
  // animation. The white inner jet ends before the coloured point.
  const outer = new Part(hull.light);
  outer.bevel(
    [PEARL, hull.light, hull.light, PEARL],
    0,
    [0, 10, 6],
    [
      [0, 0],
      [17, 1],
      [0, 75],
      [-17, 1],
    ],
  );
  const inner = new Part(hull.light);
  inner.panel(WHITE, 7, [
    [-8, 0],
    [8, 0],
    [0, 36],
  ]);
  for (const side of [-1, 1]) {
    const nozzle = side < 0 ? left : right;
    if (!nozzle) continue;
    const [x, y, size] = nozzle;
    const name = side < 0 ? 'left' : 'right';
    hull.box(INK, 2, x * side, y - 19, 34 * size, 44, 19);
    hull.box(SILVER, 3, x * side, y - 8, 34 * size, 9);
    hull.box(hull.light, 4, x * side, y, 30 * size, 7);
    const jet = group(parent, name + 'Thruster');
    jet.position.set(side * x * UNIT, -7 * UNIT, -y * UNIT);
    jet.scale.setScalar(size);
    outer.mesh(jet, name + 'FireOuter');
    inner.mesh(jet, name + 'FireInner');
  }
}

function cockpit(root: THREE.Group, hull: Part, longNose = false) {
  const c = hull.light;
  const nose = longNose ? -123 : -86;
  const shape: Point[] = [
    [0, nose],
    [36, -39],
    [54, 13],
    [29, 54],
    [-29, 54],
    [-54, 13],
    [-36, -39],
  ];
  hull.panel(INK, 16, shape, 39);
  hull.bevel([SILVER, STEEL, PEARL, STEEL, SILVER, INK, WHITE], 16, [0, -12, 36], shape);
  for (const s of [-1, 1]) {
    hull.panel(PEARL, 28, [
      [s * 22, -39],
      [s * 44, -27],
      [s * 54, 12],
      [s * 25, 49],
      [s * 36, 7],
    ]);
    hull.panel(c, 29, [
      [s * 37, 15],
      [s * 47, 13],
      [s * 23, 46],
      [s * 12, 46],
    ]);
  }
  hull.panel(c, 30, [
    [0, nose + 6],
    [7, -57],
    [0, -41],
    [-7, -57],
  ]);
  // The breathing reactor sits in a dark frame so it stays distinct at
  // gameplay scale, even under bloom. Its local origin is the pulse pivot.
  const visor = group(root, 'visorGroup');
  const frame = new Part(c);
  frame.panel(
    INK,
    37,
    [
      [0, -54],
      [32, -23],
      [31, 12],
      [0, 40],
      [-31, 12],
      [-32, -23],
    ],
    13,
  );
  frame.mesh(visor, 'mainVisor');
  const glass = new Part(c, 0, -6);
  glass.bevel(
    [c, STEEL, c, STEEL, c, PEARL],
    39,
    [0, -13, 63],
    [
      [0, -49],
      [27, -20],
      [25, 9],
      [0, 33],
      [-25, 9],
      [-27, -20],
    ],
  );
  glass.panel(WHITE, 64, [
    [0, -44],
    [5, -24],
    [22, -19],
    [5, -14],
    [0, -2],
    [-5, -14],
    [-22, -19],
    [-5, -24],
  ]);
  glass.panel(c, 64, [
    [-17, 0],
    [0, 9],
    [17, 0],
    [0, 17],
  ]);
  const core = glass.mesh(visor, 'core');
  core.position.y = 42 * UNIT;
  core.geometry.translate(0, -42 * UNIT, 0);
}

function interceptor(root: THREE.Group, hull: Part, asymmetric: boolean) {
  const c = hull.light;
  cockpit(root, hull);
  const weapons = group(root, 'weaponGroup');
  const p = new Part(c, 35, 0);
  p.panel(
    INK,
    3,
    [
      [16, -39],
      [77, -22],
      [174, 35],
      [160, 79],
      [78, 39],
      [25, 41],
    ],
    20,
  );
  p.panel(SILVER, 6, [
    [27, -39],
    [76, -23],
    [162, 28],
    [184, 72],
    [142, 57],
    [90, 21],
    [42, 14],
  ]);
  p.panel(WHITE, 8, [
    [27, -39],
    [76, -23],
    [162, 28],
    [127, 18],
    [53, -13],
  ]);
  p.panel(STEEL, 9, [
    [83, 2],
    [132, 23],
    [161, 63],
    [116, 42],
    [75, 21],
  ]);
  p.panel(c, 10, [
    [88, 7],
    [122, 23],
    [146, 50],
    [104, 30],
  ]);
  p.panel(c, 10, [
    [135, 11],
    [165, 25],
    [188, 74],
    [166, 67],
  ]);
  p.panel(WHITE, 11, [
    [145, 20],
    [161, 28],
    [177, 57],
  ]);
  p.panel(
    INK,
    12,
    [
      [40, -29],
      [73, -36],
      [94, -7],
      [83, 26],
      [47, 38],
      [31, 14],
    ],
    12,
  );
  p.panel(PEARL, 13, [
    [59, -35],
    [76, -34],
    [88, -6],
    [79, 22],
    [66, 25],
    [68, -6],
  ]);
  p.panel(c, 14, [
    [40, -25],
    [56, -33],
    [59, -12],
    [40, -3],
  ]);
  for (let i = 0; i < 3; i++)
    p.panel(SILVER, 15, [
      [43 + i * 6, 18 + i * 5],
      [62 + i * 6, 2 + i * 5],
      [63 + i * 6, 7 + i * 5],
      [45 + i * 6, 22 + i * 5],
    ]);
  const wing = p.pair(root, 'Wing');
  if (asymmetric) wing.scale.set(0.66, 1, -1);
  const barrel = new Part(c, 63, -19);
  barrel.panel(
    PEARL,
    17,
    [
      [55, -14],
      [65, -79],
      [74, -14],
    ],
    11,
  );
  barrel.box(c, 18, 65, -58, 13, 12);
  barrel.pair(weapons, 'Barrel');
  engines(root, hull, [60, 48, 1], asymmetric ? [40, 48, 0.76] : undefined);
}

function blades(root: THREE.Group, hull: Part) {
  const c = hull.light;
  cockpit(root, hull);
  const p = new Part(c, 36, 0);
  p.panel(
    PEARL,
    6,
    [
      [15, -19],
      [63, -1],
      [122, -45],
      [162, -110],
      [147, -10],
      [77, 46],
      [37, 36],
    ],
    17,
  );
  p.panel(c, 8, [
    [64, -1],
    [116, -43],
    [162, -110],
    [136, -25],
    [82, 16],
  ]);
  p.panel(INK, 9, [
    [16, -14],
    [78, 13],
    [136, -27],
    [75, 38],
    [37, 32],
  ]);
  p.panel(c, 10, [
    [49, 20],
    [108, -3],
    [66, 49],
  ]);
  p.panel(WHITE, 11, [
    [115, -43],
    [162, -110],
    [132, -48],
  ]);
  p.pair(root, 'Wing');
  const blade = new Part(c, 42, -15);
  blade.panel(
    c,
    24,
    [
      [23, -2],
      [43, -109],
      [53, -5],
    ],
    9,
  );
  blade.panel(WHITE, 26, [
    [36, -20],
    [43, -100],
    [44, -28],
  ]);
  blade.pair(root, 'Barrel');
  for (const s of [-1, 1])
    hull.panel(
      SILVER,
      8,
      [
        [s * 4, 22],
        [s * 44, 84],
        [s * 30, 30],
      ],
      14,
    );
  engines(root, hull, [0, 52, 1.32], null);
}

function phantom(root: THREE.Group, hull: Part) {
  const c = hull.light;
  cockpit(root, hull, true);
  const p = new Part(c, 22, 0);
  p.panel(
    0x514d83,
    2,
    [
      [12, -76],
      [151, 59],
      [130, 89],
      [20, 42],
      [0, 82],
    ],
    16,
  );
  p.panel(WHITE, 6, [
    [13, -76],
    [151, 59],
    [53, 11],
  ]);
  p.panel(0xa8a3ff, 8, [
    [20, -37],
    [140, 62],
    [69, 35],
    [24, 41],
  ]);
  p.panel(c, 10, [
    [20, 33],
    [132, 77],
    [68, 47],
  ]);
  p.panel(INK, 10, [
    [32, -10],
    [109, 50],
    [49, 25],
  ]);
  p.pair(root, 'Wing');
  engines(root, hull, [0, 62, 1.12], null);
}

function gunship(root: THREE.Group, hull: Part, heavy: boolean) {
  const c = hull.light;
  cockpit(root, hull);
  hull.box(STEEL, 6, 0, 3, 148, 100, 36);
  const p = new Part(c, 52, 2);
  p.panel(
    INK,
    8,
    [
      [25, -46],
      [101, -46],
      [151, -19],
      [151, 44],
      [127, 61],
      [25, 61],
    ],
    32,
  );
  p.panel(
    PEARL,
    14,
    [
      [54, -52],
      [109, -52],
      [148, -24],
      [148, 32],
      [124, 48],
      [54, 48],
    ],
    13,
  );
  p.panel(STEEL, 16, [
    [116, -45],
    [148, -24],
    [148, 32],
    [121, 46],
  ]);
  p.panel(INK, 16, [
    [62, -43],
    [98, -43],
    [116, -22],
    [116, 30],
    [62, 30],
  ]);
  p.panel(c, 17, [
    [99, -38],
    [110, -25],
    [110, 26],
    [67, 26],
    [67, 14],
    [99, 14],
  ]);
  for (let i = 0; i < 3; i++) p.box(SILVER, 18, 81, -28 + i * 15, 20, 6);
  if (heavy) {
    p.panel(c, 17, [
      [126, -33],
      [148, -24],
      [148, 24],
      [126, 37],
    ]);
    p.box(WHITE, 19, 138, -6, 6, 29);
    p.box(STEEL, 17, 84, 42, 34, 14);
  } else {
    p.panel(
      SILVER,
      19,
      [
        [115, -28],
        [182, -15],
        [171, 21],
        [110, 31],
      ],
      15,
    );
    p.panel(INK, 21, [
      [120, -21],
      [177, -10],
      [166, 17],
      [118, 23],
    ]);
    p.panel(c, 22, [
      [160, -14],
      [178, -10],
      [166, 19],
      [150, 21],
    ]);
  }
  p.pair(root, 'Wing');
  const x = heavy ? 78 : 15;
  const b = new Part(c, x, -23);
  const top = heavy ? 30 : 45;
  const length = heavy ? 75 : 98;
  b.box(PEARL, top, x, -55, heavy ? 34 : 22, length, 22);
  b.box(INK, top + 2, x, -55, heavy ? 26 : 17, length);
  b.box(c, top + 3, x, -55, heavy ? 10 : 8, length - 14);
  b.box(WHITE, top + 5, x, heavy ? -88 : -109, heavy ? 44 : 26, 21, 26);
  b.box(c, top + 6, x, heavy ? -89 : -111, heavy ? 34 : 19, 10);
  b.pair(root, 'Barrel');
  engines(root, hull, [38, 64, heavy ? 1.22 : 1.04]);
}

function satellite(root: THREE.Group, hull: Part) {
  const c = hull.light;
  const wing = new Part(c, 44);
  wing.box(SILVER, -2, 68, 0, 63, 20, 15);
  wing.panel(
    PEARL,
    0,
    [
      [65, -50],
      [181, -50],
      [165, 49],
      [65, 49],
    ],
    15,
  );
  wing.panel(INK, 2, [
    [71, -44],
    [174, -44],
    [159, 43],
    [71, 43],
  ]);
  for (let x = 0; x < 4; x++)
    for (let y = 0; y < 3; y++) wing.box(0x384e85, 3, 82 + 22 * x, -26 + 26 * y, 18, 22);
  wing.panel(c, 5, [
    [73, -8],
    [171, -8],
    [167, 8],
    [73, 8],
  ]);
  wing.pair(root, 'Wing');
  engines(root, hull, [23, 59, 0.92]);
  const hex = ellipse(63, 62, 8);
  hull.panel(SILVER, 15, hex, 38);
  hull.bevel([PEARL, STEEL, SILVER, WHITE], 15, [0, 0, 43], hex);
  hull.panel(INK, 36, ellipse(50, 48, 16), 11);
  hull.box(c, 36, 0, -73, 6, 55, 10);
  hull.box(WHITE, 37, 0, -100, 14, 14, 10);
  const p = new Part(c);
  p.bevel(
    [WHITE, c, STEEL, c],
    38,
    [0, 0, 61],
    [
      [0, -85],
      [30, 14],
      [0, 34],
      [-30, 14],
    ],
  );
  p.mesh(root, 'core');
  ring(root, 'gyroHRing', c, 46, 46, 37, 7);
}

function star(root: THREE.Group, hull: Part) {
  const c = hull.light;
  const wing = new Part(c, 130);
  wing.bevel(
    [INK, STEEL, c, WHITE],
    0,
    [130, 0, 32],
    [
      [130, -51],
      [160, 0],
      [130, 51],
      [100, 0],
    ],
  );
  wing.panel(WHITE, 33, [
    [130, -21],
    [139, 0],
    [130, 21],
    [121, 0],
  ]);
  wing.pair(root, 'Wing');
  engines(root, hull, [25, 57, 0.79]);
  hull.panel(SILVER, 9, ellipse(77, 77, 24), 30);
  hull.panel(INK, 12, ellipse(70, 70, 24));
  const p = new Part(c);
  p.bevel([0x552294, c, 0xdca3ff], 16, [0, 0, 55], ellipse(54, 54, 6));
  p.panel(WHITE, 56, [
    [0, -40],
    [9, -9],
    [38, 0],
    [9, 9],
    [0, 40],
    [-9, 9],
    [-38, 0],
    [-9, -9],
  ]);
  p.mesh(root, 'core');
  const mount = group(root, 'gyroGroup');
  mount.rotation.y = 0.56;
  ring(root, 'gyroHRing', c, 66, 66, 16, 7);
  ring(mount, 'gyroVRing', c, 143, 49, 0, 6);
  const oblique = ring(root, 'gyroTRing', c, 143, 49, 0, 6);
  oblique.rotation.y = -0.56;
}

function satellites(
  root: THREE.Group,
  light: number,
  count: number,
  radius: number,
  cubes: boolean,
) {
  const orbit = group(root, 'shieldGroup');
  const p = new Part(light);
  if (cubes) {
    p.box(light, 11, 0, 0, 22, 22, 22);
    p.box(INK, 12, 0, 0, 14, 14);
    p.box(WHITE, 13, 0, 0, 8, 8);
  } else {
    const shape = ellipse(7, 10, 4);
    p.bevel([light, WHITE], 0, [0, 0, 8], shape);
    p.bevel([light, SILVER], 0, [0, 0, -8], shape);
  }
  const source = p.mesh(orbit, 'shieldShard_0');
  for (let i = 0; i < count; i++) {
    const shard = i ? source.clone() : source;
    if (i) orbit.add(shard);
    shard.name = 'shieldShard_' + i;
    const angle = (i * 2 * Math.PI) / count;
    shard.position.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
  }
}

const templates = new Map<string, THREE.Group>();

function template(id: string, light: number) {
  const root = new THREE.Group();
  root.name = 'mesh_container';
  const hull = new Part(light);
  // The same animation contract drives banking, recoil, wing sweep, gyro
  // speed, engine flare and the expanding shard formation on level-up.
  const theme = { coreScaleAbs: 1, flameScale: 1, gyroSpeed: 1, shardRadius: 0.61, shardCount: 3 };
  switch (id) {
    case 'lash':
      blades(root, hull);
      Object.assign(theme, { flameScale: 1.15, gyroSpeed: 1.4 });
      break;
    case 'rail':
    case 'titan':
      gunship(root, hull, id === 'titan');
      Object.assign(theme, {
        flameScale: 0.9,
        gyroSpeed: id === 'titan' ? 0.55 : 0.7,
        shardRadius: 0.68,
      });
      break;
    case 'nova':
      star(root, hull);
      Object.assign(theme, { flameScale: 0.8, gyroSpeed: 1.6, shardRadius: 0.68, shardCount: 4 });
      break;
    case 'byte':
      satellite(root, hull);
      Object.assign(theme, { flameScale: 0.85, gyroSpeed: 0.9, shardRadius: 0.59, shardCount: 5 });
      break;
    case 'ghost':
      phantom(root, hull);
      Object.assign(theme, { flameScale: 1.4, gyroSpeed: 1.2, shardRadius: 0.47, shardCount: 2 });
      break;
    case 'flux':
      interceptor(root, hull, true);
      Object.assign(theme, { flameScale: 1.1, gyroSpeed: 1.9, shardRadius: 0.64, shardCount: 2 });
      break;
    default:
      interceptor(root, hull, false);
  }
  if (id !== 'nova' && id !== 'byte') {
    const gyro = group(root, 'gyroGroup');
    // These short arc segments tuck under the canopy. Keep the silhouette
    // legible when the wings are only 25 pixels across on a phone.
    const radius = id === 'ghost' ? 36 : 44;
    if (id !== 'lash' && id !== 'ghost') ring(gyro, 'gyroHRing', light, radius, radius, 32, 4);
    if (id !== 'titan' && id !== 'rail')
      ring(gyro, 'gyroVRing', light, radius, 23, 0, 4).position.y = 28 * UNIT;
  }
  hull.mesh(root, 'shell');
  satellites(root, light, theme.shardCount, theme.shardRadius, id === 'byte' || id === 'flux');
  root.userData.theme = theme;
  return root;
}

/** Geometry is immutable and shared across the roster. A pilot owns one
 * material for tint/opacity animation, so a revive cannot fade another ship. */
export function buildPlayerRig(characterId: string) {
  const { id, color } = getCharacter(characterId);
  let source = templates.get(id);
  if (!source) {
    source = template(id, color);
    templates.set(id, source);
  }
  const rig = source.clone();
  const material = paint.clone();
  rig.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.material = material;
    }
  });
  // Only release the material this instance owns.
  rig.addEventListener('removed', () => material.dispose());
  return rig;
}

function releaseDetachedRig(this: THREE.Object3D) {
  // A dive moves the same root between scenes synchronously. A disconnected
  // remote pilot leaves the scene permanently. Distinguish the two here.
  queueMicrotask(() => {
    if (this.parent) return;
    this.getObjectByName('mesh_container')?.removeFromParent();
    delete this.userData.cache;
  });
}

export function applyCharacterModel(root: THREE.Object3D, characterId: string) {
  root.addEventListener('removed', releaseDetachedRig);
  root.getObjectByName('mesh_container')?.removeFromParent();
  root.add(buildPlayerRig(characterId));
  delete root.userData.cache;
}
