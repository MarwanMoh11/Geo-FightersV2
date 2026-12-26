import {
  BufferGeometry,
  CircleGeometry,
  Color,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  Shape,
  Vector2,
  type Scene,
} from 'three';
import type { Entity } from '../core/world';

const segments = 16;
const charged = new Color(0xffdd58);
const spent = new Color(0x424c67);
const ink = 0x0a1328;
type Point = [number, number];

function panel(x: number, z: number, cut: number, centerZ = 0): Point[] {
  return [
    [-x + cut, centerZ - z],
    [x - cut, centerZ - z],
    [x, centerZ - z + cut],
    [x, centerZ + z - cut],
    [x - cut, centerZ + z],
    [-x + cut, centerZ + z],
    [-x, centerZ + z - cut],
    [-x, centerZ - z + cut],
  ];
}

// Bake the case, armored corners and raised lock into one draw. Hard side
// shading keeps the symbol legible independent of the arena's lights.
function caseGeometry() {
  const vertices: number[] = [];
  const colors: number[] = [];
  function plate(hex: number, base: number, top: number, outline: Point[]) {
    const shape = new Shape(outline.map(([x, z]) => new Vector2(x, -z)));
    const geo = new ExtrudeGeometry(shape, { depth: top - base, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    const p = geo.getAttribute('position');
    const n = geo.getAttribute('normal');
    const color = new Color(hex);
    for (let i = 0; i < p.count; i++) {
      const light = Math.max(0.1, 0.45 + 0.55 * n.getY(i) - 0.26 * n.getX(i) + 0.18 * n.getZ(i));
      vertices.push(p.getX(i), base + p.getY(i), p.getZ(i));
      colors.push(color.r * light, color.g * light, color.b * light);
    }
    geo.dispose();
  }

  plate(0x39405b, 0.06, 0.4, panel(1.28, 1.15, 0.46));
  plate(0xce791d, 0.4, 0.47, panel(1.21, 1.1, 0.44));
  plate(0x323347, 0.47, 0.51, panel(1.1, 1.01, 0.39));
  plate(ink, 0.51, 0.55, panel(0.94, 0.9, 0.32));
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      const corner = (points: Point[]): Point[] => points.map(([u, v]) => [x * u, z * v]);
      plate(
        z === -1 ? 0xffc23a : 0xf7a623,
        0.4,
        0.61,
        corner([
          [0.44, 1.15],
          [0.82, 1.15],
          [1.27, 0.7],
          [1.27, 0.3],
          [1, 0.3],
          [1, 0.59],
          [0.7, 0.89],
          [0.44, 0.89],
        ]),
      );
      plate(
        0xffef95,
        0.61,
        0.63,
        corner([
          [0.74, 1.08],
          [1.2, 0.62],
          [1.2, 0.74],
          [0.86, 1.08],
        ]),
      );
    }
    plate(0xfff6b5, 0.47, 0.5, [
      [x * 1.13, -0.18],
      [x * 1.21, -0.18],
      [x * 1.21, 0.18],
      [x * 1.13, 0.18],
    ]);
  }

  // The shackle stays upright in deck space even when the underlying
  // enemy rotates. Give the keyhole enough negative space at phone sizes.
  plate(0xfff4b7, 0.55, 0.62, [
    [-0.49, -0.02],
    [-0.49, -0.52],
    [-0.25, -0.76],
    [0.25, -0.76],
    [0.49, -0.52],
    [0.49, -0.02],
    [0.26, -0.02],
    [0.26, -0.42],
    [0.14, -0.54],
    [-0.14, -0.54],
    [-0.26, -0.42],
    [-0.26, -0.02],
  ]);
  plate(0xffcf40, 0.55, 0.66, panel(0.65, 0.41, 0.11, 0.27));
  plate(ink, 0.66, 0.68, [
    [-0.18, 0.14],
    [-0.08, 0.04],
    [0.08, 0.04],
    [0.18, 0.14],
    [0.18, 0.25],
    [0.095, 0.34],
    [0.13, 0.53],
    [-0.13, 0.53],
    [-0.095, 0.34],
    [-0.18, 0.25],
  ]);

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return geo;
}

function buildVault() {
  const root = new Group();
  root.name = 'data-vault';
  const surface = { toneMapped: false, fog: false };
  const body = new Mesh(caseGeometry(), new MeshBasicMaterial({ ...surface, vertexColors: true }));
  body.name = 'vault-body';
  const track = new Mesh(
    new CircleGeometry(1.8, 64).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({ ...surface, color: 0x050c1c }),
  );
  track.name = 'vault-track';
  track.position.y = 0.042;

  const step = (2 * Math.PI) / segments;
  const gap = 0.054;
  const tick = new RingGeometry(1.51, 1.73, 5, 1, gap / 2, step - gap).rotateX(-Math.PI / 2);
  const ring = new InstancedMesh(tick, new MeshBasicMaterial(surface), segments);
  ring.name = 'vault-health';
  ring.position.y = 0.07;
  const rotation = new Matrix4();
  for (let i = 0; i < segments; i++) {
    // Fill clockwise from twelve o'clock, deplete toward it.
    ring.setMatrixAt(i, rotation.makeRotationY(Math.PI / 2 - step * (i + 1)));
  }
  root.add(track, ring, body);
  return { root, ring, live: -1 };
}

let model: ReturnType<typeof buildVault> | undefined;

/** One timed vault per arena. Keep GPU resources across rematches and
 * mirror replacements, independent of the lifetime of the ECS enemy. */
export function renderVault(scene: Scene, vault: Entity | undefined) {
  if (!vault) {
    if (model?.root.visible) {
      model.root.visible = false;
      model.root.removeFromParent();
    }
    return;
  }
  const view = (model ??= buildVault());
  if (view.root.parent !== scene) scene.add(view.root);
  view.root.visible = true;
  view.root.position.set(vault.position.x, 0, vault.position.z);
  const hp = vault.health;
  const fraction = hp && hp.max > 0 ? hp.current / hp.max : 0;
  const live = Number.isFinite(fraction)
    ? Math.ceil(Math.max(0, Math.min(1, fraction)) * segments)
    : 0;
  if (view.live === live) return;
  for (let i = 0; i < segments; i++) view.ring.setColorAt(i, i < live ? charged : spent);
  view.ring.instanceColor!.needsUpdate = true;
  view.live = live;
}
