import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  ShapeUtils,
  Vector2,
} from 'three';
import type { Entity } from '../core/world';

type Kind = NonNullable<Entity['anomalyType']>;
const palette = {
  overclock: { tint: 0x16dfff, lamp: 0xb4faff },
  defrag: { tint: 0xc271ff, lamp: 0xf4d8ff },
  leak: { tint: 0xff4055, lamp: 0xffc395 },
};
const ink = 0x07112a;
const fields = new Map<Kind, BufferGeometry>();

/** Flat, upward-facing triangles in XZ deck coordinates. Vertex alpha keeps
 * the tile, border and emblem in one transparent draw, even on low settings. */
function fieldGeometry(kind: Kind) {
  const { tint, lamp } = palette[kind];
  const vertices: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const paint = new Color();

  function plate(hex: number, alpha: number, points: number[], turns = 0) {
    const start = vertices.length / 3;
    const path: Vector2[] = [];
    paint.setHex(hex);
    for (let i = 0; i < points.length; i += 2) {
      let x = points[i],
        z = points[i + 1];
      for (let turn = 0; turn < turns; turn++) [x, z] = [-z, x];
      vertices.push(x, 0, z);
      colors.push(paint.r, paint.g, paint.b, alpha);
      path.push(new Vector2(x, -z));
    }
    for (const [a, b, c] of ShapeUtils.triangulateShape(path, [])) {
      indices.push(start + a, start + b, start + c);
    }
  }

  // The entire rim sits INSIDE the 6 × 6 trigger. A dark inner keyline
  // separates it from bright rail warnings and the Data Core's gold inlays.
  plate(tint, kind === 'leak' ? 0.21 : 0.14, [-3, -3, 3, -3, 3, 3, -3, 3]);
  for (let side = 0; side < 4; side++) {
    plate(ink, 0.65, [-3, -3, 3, -3, 2.72, -2.72, -2.72, -2.72], side);
    plate(tint, 0.95, [-3, -3, 3, -3, 2.88, -2.88, -2.88, -2.88], side);
    plate(lamp, 0.98, [-3, -3, -2, -3, -2, -2.78, -2.78, -2.78, -2.78, -2, -3, -2], side);
    if (kind === 'leak') {
      // Safety stripes remain identifiable when the fighter covers the glyph.
      for (let i = -2; i <= 2; i++) {
        const x = i * 0.46;
        plate(lamp, 0.93, [x, -2.85, x + 0.2, -2.85, x, -2.56, x - 0.2, -2.56], side);
      }
    }
  }

  if (kind === 'leak') {
    plate(ink, 0.9, [0, -1.34, 1.4, 1.05, -1.4, 1.05]);
    plate(tint, 1, [0, -1.14, 1.21, 0.94, -1.21, 0.94]);
    plate(ink, 1, [0, -0.75, 0.87, 0.74, -0.87, 0.74]);
    plate(0xffeddb, 1, [-0.14, -0.33, 0.14, -0.33, 0.1, 0.2, -0.1, 0.2]);
    plate(0xffeddb, 1, [-0.13, 0.34, 0.13, 0.34, 0.13, 0.59, -0.13, 0.59]);
  } else {
    plate(
      ink,
      0.74,
      [-0.5, -1.1, 0.5, -1.1, 1.1, -0.5, 1.1, 0.5, 0.5, 1.1, -0.5, 1.1, -1.1, 0.5, -1.1, -0.5],
    );
    if (kind === 'overclock') {
      plate(
        lamp,
        1,
        [
          -0.08, -0.91, 0.61, -0.91, 0.08, -0.18, 0.71, -0.18, -0.44, 0.99, -0.14, 0.18, -0.71,
          0.18,
        ],
      );
    } else {
      // Defrag is a healing field with a movement boost.
      plate(
        lamp,
        1,
        [
          -0.24, -0.77, 0.24, -0.77, 0.24, -0.24, 0.77, -0.24, 0.77, 0.24, 0.24, 0.24, 0.24, 0.77,
          -0.24, 0.77, -0.24, 0.24, -0.77, 0.24, -0.77, -0.24, -0.24, -0.24,
        ],
      );
      for (const x of [-1.62, 1.62]) {
        plate(tint, 1, [
          x - 0.35,
          0.26,
          x - 0.35,
          -0.06,
          x,
          -0.39,
          x + 0.35,
          -0.06,
          x + 0.35,
          0.26,
          x,
          -0.06,
        ]);
      }
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 4));
  geometry.setIndex(indices);
  return geometry;
}

export function anomalyArt(kind: Kind) {
  let geometry = fields.get(kind);
  if (!geometry) {
    geometry = fieldGeometry(kind);
    fields.set(kind, geometry);
  }
  // detachTransform disposes the root material on expiry and run reset.
  // Geometry stays shared. There are no textures, child meshes or tick updates.
  const mesh = new Mesh(
    geometry,
    new MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    }),
  );
  mesh.name = 'anomaly-' + kind;
  mesh.renderOrder = 1.5;
  return mesh;
}
