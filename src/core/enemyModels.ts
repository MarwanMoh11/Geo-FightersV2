import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { getQualityProfile, isMobile } from './quality';
import { EnemyType } from './enemyTypes';

const boxGeometry = new THREE.BoxGeometry(1, 1, 1);
const sphereGeometry = new THREE.SphereGeometry(1, 12, 12);
const cylinderYGeometry = new THREE.CylinderGeometry(1, 1, 1, 8);
const cylinderZGeometry = new THREE.CylinderGeometry(1, 1, 1, 8);
cylinderZGeometry.rotateX(Math.PI / 2);
const coneZGeometry = new THREE.ConeGeometry(1, 1, 8);
coneZGeometry.rotateX(Math.PI / 2);
const torusGeometry = new THREE.TorusGeometry(1, 0.03, 8, 24);
const octahedronGeometry = new THREE.OctahedronGeometry(1);
const icosahedronGeometry = new THREE.IcosahedronGeometry(1, 1);

// --- ENEMY VISUALS (Phase 1.8 bestiary) ---
// Every enemy type is one merged geometry pair: a SOLID layer (lit, standard
// material, baked vertex-color gradients) plus a GLOW layer (additive,
// unlit) that carries eyes, cores, seams and vents. Both layers render as
// InstancedMesh — the whole horde costs at most 2 draw calls per type, and
// geometry detail is paid once no matter how many enemies are alive.
export interface CachedGeom {
  solid: THREE.BufferGeometry;
  glow?: THREE.BufferGeometry;
}
export const cachedEnemyGeometries = new Map<string, CachedGeom>();

function getModelMatrix(
  pos: THREE.Vector3,
  scale: THREE.Vector3,
  rot?: THREE.Euler,
): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  if (rot) q.setFromEuler(rot);
  m.compose(pos, q, scale);
  return m;
}

function createColoredGeometry(
  geom: THREE.BufferGeometry,
  colorHex: number,
  matrix?: THREE.Matrix4,
): THREE.BufferGeometry {
  let g = geom.clone();
  if (matrix) {
    g.applyMatrix4(matrix);
  }
  if (g.index) {
    g = g.toNonIndexed();
  }
  const count = g.attributes.position.count;
  const colors = new Float32Array(count * 3);
  const color = new THREE.Color(colorHex);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

/** Bake a vertical dark→hot vertex-color gradient (free richness at render time). */
function createGradientGeometry(
  geom: THREE.BufferGeometry,
  bottomHex: number,
  topHex: number,
  matrix?: THREE.Matrix4,
): THREE.BufferGeometry {
  let g = geom.clone();
  if (matrix) {
    g.applyMatrix4(matrix);
  }
  if (g.index) {
    g = g.toNonIndexed();
  }
  g.computeBoundingBox();
  const bb = g.boundingBox!;
  const span = Math.max(1e-5, bb.max.y - bb.min.y);
  const pos = g.attributes.position;
  const cBottom = new THREE.Color(bottomHex);
  const cTop = new THREE.Color(topHex);
  const tmp = new THREE.Color();
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) - bb.min.y) / span;
    tmp.copy(cBottom).lerp(cTop, t);
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

// Tiny builder helpers so each design below reads as a parts list
type Parts = THREE.BufferGeometry[];
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const S3 = (s: number) => new THREE.Vector3(s, s, s);

export function pregenerateAllEnemyGeometries(): void {
  // 1. GLITCH — a torn fragment of corrupted data: jagged shard cluster with
  //    glow slivers that read as the render tearing itself apart.
  {
    const solid: Parts = [];
    const glow: Parts = [];
    const shards: [number, number, number, number, number, number, number, number, number][] = [
      // sx, sy, sz, px, py, pz, rx, ry, rz
      [0.3, 0.06, 0.18, 0, 0, 0, 0.4, 0.7, 0.2],
      [0.22, 0.05, 0.13, 0.12, 0.09, -0.06, -0.5, 1.9, 0.6],
      [0.26, 0.04, 0.1, -0.11, -0.07, 0.08, 0.9, -0.8, -0.4],
      [0.18, 0.05, 0.1, 0.05, -0.12, -0.1, -1.1, 0.3, 0.9],
      [0.14, 0.04, 0.09, -0.06, 0.14, 0.03, 0.2, -1.4, -0.7],
    ];
    for (const [sx, sy, sz, px, py, pz, rx, ry, rz] of shards) {
      solid.push(
        createGradientGeometry(
          boxGeometry,
          0x032213,
          0x00cc66,
          getModelMatrix(V3(px, py, pz), V3(sx, sy, sz), new THREE.Euler(rx, ry, rz)),
        ),
      );
    }
    solid.push(
      createGradientGeometry(
        octahedronGeometry,
        0x054427,
        0x00ee77,
        getModelMatrix(V3(0, 0, 0), new THREE.Vector3(0.12, 0.2, 0.09)),
      ),
    );
    // Glow: torn slivers + hot core + a trail of escaping fragments
    const slivers: [number, number, number, number][] = [
      [0.09, 0.05, 0.6, 0.4],
      [-0.12, -0.02, -0.5, -0.7],
      [0.02, 0.12, 0.2, -1.1],
      [-0.05, -0.11, -0.9, 0.8],
    ];
    for (const [px, py, rz, rx] of slivers) {
      glow.push(
        createColoredGeometry(
          boxGeometry,
          0x00ff88,
          getModelMatrix(
            V3(px, py, 0),
            new THREE.Vector3(0.018, 0.3, 0.018),
            new THREE.Euler(rx, 0, rz),
          ),
        ),
      );
    }
    glow.push(createColoredGeometry(boxGeometry, 0x99ffcc, getModelMatrix(V3(0, 0, 0), S3(0.08))));
    for (let i = 0; i < 3; i++) {
      glow.push(
        createColoredGeometry(
          octahedronGeometry,
          0x00ff88,
          getModelMatrix(V3((i % 2 ? -1 : 1) * 0.07, i * 0.05 - 0.05, -0.34 - i * 0.1), S3(0.028)),
        ),
      );
    }
    cachedEnemyGeometries.set(EnemyType.GLITCH, {
      solid: BufferGeometryUtils.mergeGeometries(solid),
      glow: BufferGeometryUtils.mergeGeometries(glow),
    });
  }

  // 2. VIRUS — a pathogen: asymmetric hot-tipped spikes around a sickly body,
  //    nucleus burning on the glow layer.
  {
    const solid: Parts = [];
    const glow: Parts = [];
    solid.push(
      createGradientGeometry(
        icosahedronGeometry,
        0x40001a,
        0xcc1140,
        getModelMatrix(V3(0, 0, 0), S3(0.26)),
      ),
    );
    const spikeDirs = [
      V3(0, 1, 1.618),
      V3(0, 1, -1.618),
      V3(0, -1, 1.618),
      V3(0, -1, -1.618),
      V3(1, 1.618, 0),
      V3(1, -1.618, 0),
      V3(-1, 1.618, 0),
      V3(-1, -1.618, 0),
      V3(1.618, 0, 1),
      V3(1.618, 0, -1),
      V3(-1.618, 0, 1),
      V3(-1.618, 0, -1),
    ];
    spikeDirs.forEach((v, i) => {
      v.normalize();
      const len = [0.13, 0.19, 0.16][i % 3]; // asymmetry: three spike lengths
      const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), v);
      const m = new THREE.Matrix4().compose(
        v.clone().multiplyScalar(0.26 + len * 0.5),
        q,
        new THREE.Vector3(0.018, len, 0.018),
      );
      solid.push(createColoredGeometry(cylinderYGeometry, 0x551133, m));
      glow.push(
        createColoredGeometry(
          octahedronGeometry,
          0xff66aa,
          getModelMatrix(v.clone().multiplyScalar(0.28 + len), S3(0.03)),
        ),
      );
    });
    glow.push(
      createColoredGeometry(sphereGeometry, 0xff2266, getModelMatrix(V3(0, 0, 0), S3(0.14))),
    );
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      glow.push(
        createColoredGeometry(
          octahedronGeometry,
          0xff88bb,
          getModelMatrix(
            V3(Math.cos(a) * 0.24, Math.sin(a * 2) * 0.1, Math.sin(a) * 0.24),
            S3(0.02),
          ),
        ),
      );
    }
    cachedEnemyGeometries.set(EnemyType.VIRUS, {
      solid: BufferGeometryUtils.mergeGeometries(solid),
      glow: BufferGeometryUtils.mergeGeometries(glow),
    });
  }

  // 3. FIREWALL — a literal gate, wider than tall: heavy pillars and lintel
  //    framing a burning grid inset on the glow layer.
  {
    const solid: Parts = [];
    const glow: Parts = [];
    for (const side of [-1, 1]) {
      solid.push(
        createGradientGeometry(
          boxGeometry,
          0x140a04,
          0x66290a,
          getModelMatrix(V3(0.48 * side, 0, 0), new THREE.Vector3(0.16, 0.66, 0.16)),
        ),
      );
      solid.push(
        createColoredGeometry(
          boxGeometry,
          0x1c1008,
          getModelMatrix(V3(0.48 * side, -0.36, 0), new THREE.Vector3(0.22, 0.08, 0.22)),
        ),
      );
      glow.push(
        createColoredGeometry(
          sphereGeometry,
          0xffaa00,
          getModelMatrix(V3(0.48 * side, 0.36, 0), S3(0.045)),
        ),
      );
    }
    solid.push(
      createGradientGeometry(
        boxGeometry,
        0x33150a,
        0x66290a,
        getModelMatrix(V3(0, 0.36, 0), new THREE.Vector3(1.1, 0.14, 0.18)),
      ),
    );
    for (const y of [-0.12, 0.04, 0.2]) {
      glow.push(
        createColoredGeometry(
          boxGeometry,
          0xff5500,
          getModelMatrix(V3(0, y, 0), new THREE.Vector3(0.8, 0.028, 0.05)),
        ),
      );
    }
    for (const x of [-0.27, -0.09, 0.09, 0.27]) {
      glow.push(
        createColoredGeometry(
          boxGeometry,
          0xff7700,
          getModelMatrix(V3(x, 0.03, 0), new THREE.Vector3(0.028, 0.5, 0.05)),
        ),
      );
    }
    for (const x of [-0.3, 0, 0.3]) {
      glow.push(
        createColoredGeometry(
          octahedronGeometry,
          0xffaa33,
          getModelMatrix(V3(x, 0.46, 0), S3(0.03)),
        ),
      );
    }
    cachedEnemyGeometries.set(EnemyType.FIREWALL, {
      solid: BufferGeometryUtils.mergeGeometries(solid),
      glow: BufferGeometryUtils.mergeGeometries(glow),
    });
  }

  // 4. ENFORCER — a riot knight: the body hides behind a big frontal energy
  //    shield whose glowing frame explains its projectile-blocking mechanic.
  {
    const solid: Parts = [];
    const glow: Parts = [];
    solid.push(
      createGradientGeometry(
        cylinderYGeometry,
        0x0e1a24,
        0x2e4054,
        getModelMatrix(V3(0, 0, -0.12), new THREE.Vector3(0.14, 0.3, 0.14)),
      ),
    );
    solid.push(
      createGradientGeometry(
        boxGeometry,
        0x16242f,
        0x33465a,
        getModelMatrix(V3(0, 0.22, -0.1), new THREE.Vector3(0.13, 0.1, 0.12)),
      ),
    );
    solid.push(
      createColoredGeometry(
        boxGeometry,
        0x0c141c,
        getModelMatrix(V3(0, 0, 0.2), new THREE.Vector3(0.56, 0.42, 0.05)),
      ),
    );
    for (const side of [-1, 1]) {
      solid.push(
        createColoredGeometry(
          cylinderZGeometry,
          0x1a2836,
          getModelMatrix(V3(0.17 * side, 0, 0.05), new THREE.Vector3(0.024, 0.024, 0.24)),
        ),
      );
      solid.push(
        createColoredGeometry(
          boxGeometry,
          0x22303e,
          getModelMatrix(V3(0.17 * side, 0.16, -0.1), new THREE.Vector3(0.1, 0.06, 0.1)),
        ),
      );
    }
    // Shield frame + chevron + visor: the glow layer sells the wall of light
    glow.push(
      createColoredGeometry(
        boxGeometry,
        0x00ffcc,
        getModelMatrix(V3(0, 0.21, 0.23), new THREE.Vector3(0.56, 0.025, 0.02)),
      ),
    );
    glow.push(
      createColoredGeometry(
        boxGeometry,
        0x00ffcc,
        getModelMatrix(V3(0, -0.21, 0.23), new THREE.Vector3(0.56, 0.025, 0.02)),
      ),
    );
    for (const side of [-1, 1]) {
      glow.push(
        createColoredGeometry(
          boxGeometry,
          0x00ffcc,
          getModelMatrix(V3(0.27 * side, 0, 0.23), new THREE.Vector3(0.025, 0.42, 0.02)),
        ),
      );
      glow.push(
        createColoredGeometry(
          boxGeometry,
          0x00ffcc,
          getModelMatrix(
            V3(-0.05 * side, -0.02, 0.235),
            new THREE.Vector3(0.16, 0.03, 0.02),
            new THREE.Euler(0, 0, 0.6 * side),
          ),
        ),
      );
    }
    glow.push(
      createColoredGeometry(
        boxGeometry,
        0x00ffcc,
        getModelMatrix(V3(0, 0.22, -0.03), new THREE.Vector3(0.1, 0.02, 0.02)),
      ),
    );
    glow.push(
      createColoredGeometry(
        octahedronGeometry,
        0x00ffcc,
        getModelMatrix(V3(0, -0.06, -0.3), S3(0.035)),
      ),
    );
    cachedEnemyGeometries.set(EnemyType.ENFORCER, {
      solid: BufferGeometryUtils.mergeGeometries(solid),
      glow: BufferGeometryUtils.mergeGeometries(glow),
    });
  }

  // 5. COLOSSUS — an industrial hulk: stacked segment tower with burning
  //    vents and the cargo pods it "sheds" as adds.
  {
    const solid: Parts = [];
    const glow: Parts = [];
    const segs: [number, number][] = [
      [0.34, -0.2],
      [0.28, 0],
      [0.22, 0.2],
    ];
    for (const [r, y] of segs) {
      solid.push(
        createGradientGeometry(
          cylinderYGeometry,
          0x0c0c0c,
          0x3a2415,
          getModelMatrix(V3(0, y, 0), new THREE.Vector3(r, 0.2, r)),
        ),
      );
    }
    solid.push(
      createColoredGeometry(
        cylinderYGeometry,
        0x151210,
        getModelMatrix(V3(0.1, 0.38, -0.06), new THREE.Vector3(0.07, 0.18, 0.07)),
      ),
    );
    for (const side of [-1, 1]) {
      solid.push(
        createGradientGeometry(
          boxGeometry,
          0x141210,
          0x33261a,
          getModelMatrix(V3(0.38 * side, -0.08, 0), new THREE.Vector3(0.16, 0.14, 0.22)),
        ),
      );
      // pod windows
      glow.push(
        createColoredGeometry(
          octahedronGeometry,
          0xffcc55,
          getModelMatrix(V3(0.38 * side, -0.05, 0.12), S3(0.02)),
        ),
      );
    }
    // vent slits at the two segment seams
    for (const [ring, y] of [
      [0.3, -0.1],
      [0.24, 0.1],
    ] as [number, number][]) {
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        glow.push(
          createColoredGeometry(
            boxGeometry,
            0xffaa22,
            getModelMatrix(
              V3(Math.cos(a) * ring, y, Math.sin(a) * ring),
              new THREE.Vector3(0.02, 0.1, 0.02),
            ),
          ),
        );
      }
    }
    glow.push(
      createColoredGeometry(
        octahedronGeometry,
        0xff8800,
        getModelMatrix(V3(0.1, 0.49, -0.06), S3(0.045)),
      ),
    );
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      glow.push(
        createColoredGeometry(
          octahedronGeometry,
          0xff9911,
          getModelMatrix(V3(Math.cos(a) * 0.35, -0.31, Math.sin(a) * 0.35), S3(0.03)),
        ),
      );
    }
    cachedEnemyGeometries.set(EnemyType.COLOSSUS, {
      solid: BufferGeometryUtils.mergeGeometries(solid),
      glow: BufferGeometryUtils.mergeGeometries(glow),
    });
  }

  // 6. WARDEN — an unstable prism caught permanently mid-teleport: crystal
  //    slices offset sideways with light leaking through the gaps.
  {
    const solid: Parts = [];
    const glow: Parts = [];
    const slices: [number, number][] = [
      [-0.15, -0.07],
      [0, 0.05],
      [0.15, -0.02],
    ];
    for (const [y, x] of slices) {
      solid.push(
        createGradientGeometry(
          octahedronGeometry,
          0x2a0026,
          0xff33cc,
          getModelMatrix(V3(x, y, 0), new THREE.Vector3(0.17, 0.13, 0.17)),
        ),
      );
    }
    for (const y of [-0.075, 0.075]) {
      glow.push(
        createColoredGeometry(
          boxGeometry,
          0x00ffff,
          getModelMatrix(V3(0, y, 0), new THREE.Vector3(0.24, 0.012, 0.24)),
        ),
      );
    }
    glow.push(
      createColoredGeometry(
        octahedronGeometry,
        0x00ffff,
        getModelMatrix(V3(0, 0.05, 0.19), S3(0.04)),
      ),
    );
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      glow.push(
        createColoredGeometry(
          octahedronGeometry,
          0xff33cc,
          getModelMatrix(V3(Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5), S3(0.045)),
        ),
      );
    }
    cachedEnemyGeometries.set(EnemyType.WARDEN, {
      solid: BufferGeometryUtils.mergeGeometries(solid),
      glow: BufferGeometryUtils.mergeGeometries(glow),
    });
  }

  // 7. HYDRA — three linked serpent heads with burning eyes and a spine
  //    ridge; killing it should feel like decapitating a cluster.
  {
    const solid: Parts = [];
    const glow: Parts = [];
    const heads: [number, number, number, number][] = [
      [-0.3, 0, 0.04, 0.15],
      [0, 0.1, 0, 0.19],
      [0.3, 0, 0.04, 0.15],
    ];
    for (const [x, y, z, r] of heads) {
      solid.push(
        createGradientGeometry(
          icosahedronGeometry,
          0x22000a,
          0xcc1133,
          getModelMatrix(V3(x, y, z), S3(r)),
        ),
      );
      for (const side of [-1, 1]) {
        glow.push(
          createColoredGeometry(
            octahedronGeometry,
            0x00ffee,
            getModelMatrix(
              V3(x + r * 0.36 * side, y + r * 0.84, z + r * 0.38),
              V3(0.044, 0.037, 0.027),
              new THREE.Euler(0, side * 0.35, 0),
            ),
          ),
        );
      }
      glow.push(
        createColoredGeometry(
          boxGeometry,
          0xff3355,
          getModelMatrix(V3(x, y + r * 0.61, z + r * 0.77), V3(0.105, 0.024, 0.024)),
        ),
      );
    }
    for (const side of [-1, 1]) {
      solid.push(
        createColoredGeometry(
          cylinderYGeometry,
          0x44000f,
          getModelMatrix(
            V3(0.15 * side, 0.05, 0.02),
            new THREE.Vector3(0.025, 0.28, 0.025),
            new THREE.Euler(0, 0, Math.PI / 2),
          ),
        ),
      );
      glow.push(
        createColoredGeometry(
          boxGeometry,
          0x00ffcc,
          getModelMatrix(V3(0.15 * side, 0.09, 0.02), new THREE.Vector3(0.24, 0.012, 0.012)),
        ),
      );
    }
    for (let i = 0; i < 5; i++) {
      const x = -0.24 + i * 0.12;
      solid.push(
        createColoredGeometry(
          octahedronGeometry,
          0x88112a,
          getModelMatrix(V3(x, 0.22 - Math.abs(x) * 0.3, 0), new THREE.Vector3(0.03, 0.05, 0.03)),
        ),
      );
    }
    cachedEnemyGeometries.set(EnemyType.HYDRA, {
      solid: BufferGeometryUtils.mergeGeometries(solid),
      glow: BufferGeometryUtils.mergeGeometries(glow),
    });
  }

  // Eight pieces of armor mark the spokes of its barrage. Put the iris
  // on the dorsal face so the pilot can read it at arena camera pitch.
  {
    const solid: Parts = [];
    const glow: Parts = [];
    const flat = new THREE.Euler(Math.PI / 2, 0, 0);
    solid.push(
      createGradientGeometry(
        cylinderYGeometry,
        0x110323,
        0x36064c,
        getModelMatrix(V3(0, 0, 0), V3(0.375, 0.28, 0.375)),
      ),
    );
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const sin = Math.sin(a),
        cos = Math.cos(a);
      const angle = new THREE.Euler(0, a, 0);
      solid.push(
        createGradientGeometry(
          boxGeometry,
          0x250730,
          0x983bda,
          getModelMatrix(V3(sin * 0.418, 0, cos * 0.418), V3(0.244, 0.32, 0.135), angle),
        ),
      );
      glow.push(
        createColoredGeometry(
          boxGeometry,
          0xc880ff,
          getModelMatrix(V3(sin * 0.468, 0.17, cos * 0.468), V3(0.21, 0.018, 0.028), angle),
        ),
      );
      if (i % 2 === 0) {
        const mid = a + Math.PI / 8;
        glow.push(
          createColoredGeometry(
            octahedronGeometry,
            0xffa5ff,
            getModelMatrix(
              V3(Math.sin(mid) * 0.455, 0.19, Math.cos(mid) * 0.455),
              V3(0.036, 0.042, 0.064),
              new THREE.Euler(0, mid, 0),
            ),
          ),
        );
      }
    }
    glow.push(
      createColoredGeometry(torusGeometry, 0xaa44ff, getModelMatrix(V3(0, 0, 0), S3(0.5), flat)),
      createColoredGeometry(
        sphereGeometry,
        0xff92e6,
        getModelMatrix(V3(0, 0.18, 0), V3(0.328, 0.065, 0.194)),
      ),
      createColoredGeometry(
        torusGeometry,
        0xf84cff,
        getModelMatrix(V3(0, 0.244, 0), S3(0.184), flat),
      ),
    );
    // Opaque iris and pupil occlude the additive lens behind them.
    solid.push(
      createColoredGeometry(
        cylinderYGeometry,
        0xb510d5,
        getModelMatrix(V3(0, 0.243, 0), V3(0.167, 0.04, 0.167)),
      ),
      createColoredGeometry(
        cylinderYGeometry,
        0x07030f,
        getModelMatrix(V3(0, 0.272, 0), V3(0.118, 0.035, 0.118)),
      ),
    );
    glow.push(
      createColoredGeometry(
        sphereGeometry,
        0xffffff,
        getModelMatrix(V3(-0.063, 0.289, -0.051), S3(0.043)),
      ),
      createColoredGeometry(
        octahedronGeometry,
        0xffa1ee,
        getModelMatrix(V3(0.068, 0.295, 0.05), S3(0.024)),
      ),
    );
    cachedEnemyGeometries.set(EnemyType.OVERSEER, {
      solid: BufferGeometryUtils.mergeGeometries(solid),
      glow: BufferGeometryUtils.mergeGeometries(glow),
    });
  }

  // 9. SPITTER — squat barbed lobber: spiky dark body with hot magenta core,
  //    forward-projecting cone barbs that read the lob direction.
  {
    const solid: Parts = [];
    const glow: Parts = [];
    solid.push(
      createGradientGeometry(
        icosahedronGeometry,
        0x2a0022,
        0xcc1188,
        getModelMatrix(V3(0, 0, 0), new THREE.Vector3(0.26, 0.2, 0.26)),
      ),
    );
    solid.push(
      createGradientGeometry(
        boxGeometry,
        0x1a001a,
        0xaa1177,
        getModelMatrix(V3(0, -0.08, 0), new THREE.Vector3(0.3, 0.06, 0.3)),
      ),
    );
    const barbs: [number, number, number][] = [
      [0, 0.06, 0.28],
      [-0.18, 0, 0.18],
      [0.18, 0, 0.18],
      [0, -0.06, 0.22],
    ];
    for (const [px, py, pz] of barbs) {
      solid.push(
        createColoredGeometry(
          coneZGeometry,
          0x661144,
          getModelMatrix(V3(px, py, pz), new THREE.Vector3(0.05, 0.05, 0.11)),
        ),
      );
    }
    solid.push(
      createColoredGeometry(
        octahedronGeometry,
        0x551144,
        getModelMatrix(V3(0, 0, -0.18), new THREE.Vector3(0.07, 0.07, 0.07)),
      ),
    );
    glow.push(
      createColoredGeometry(sphereGeometry, 0xff44aa, getModelMatrix(V3(0, 0, 0), S3(0.1))),
    );
    const glowBarbs: [number, number, number][] = [
      [0, 0.06, 0.32],
      [0, -0.06, 0.26],
    ];
    for (const [px, py, pz] of glowBarbs) {
      glow.push(
        createColoredGeometry(
          octahedronGeometry,
          0xff77cc,
          getModelMatrix(V3(px, py, pz), new THREE.Vector3(0.028, 0.028, 0.07)),
        ),
      );
    }
    cachedEnemyGeometries.set(EnemyType.SPITTER, {
      solid: BufferGeometryUtils.mergeGeometries(solid),
      glow: BufferGeometryUtils.mergeGeometries(glow),
    });
  }

  // 10. STALKER — needle predator: stretched diamond body with rear fins and
  //    a forward "eye" tip that reads the dash direction.
  {
    const solid: Parts = [];
    const glow: Parts = [];
    solid.push(
      createGradientGeometry(
        octahedronGeometry,
        0x001a22,
        0x11ccaa,
        getModelMatrix(V3(0, 0, 0), new THREE.Vector3(0.15, 0.15, 0.35)),
      ),
    );
    solid.push(
      createColoredGeometry(
        boxGeometry,
        0x004444,
        getModelMatrix(V3(0, 0.11, -0.18), new THREE.Vector3(0.22, 0.022, 0.08)),
      ),
    );
    solid.push(
      createColoredGeometry(
        boxGeometry,
        0x004444,
        getModelMatrix(V3(0, -0.11, -0.18), new THREE.Vector3(0.22, 0.022, 0.08)),
      ),
    );
    solid.push(
      createColoredGeometry(
        coneZGeometry,
        0x115566,
        getModelMatrix(V3(0, 0, 0.32), new THREE.Vector3(0.04, 0.04, 0.08)),
      ),
    );
    glow.push(
      createColoredGeometry(
        boxGeometry,
        0x33ffdd,
        getModelMatrix(V3(0, 0, 0.05), new THREE.Vector3(0.022, 0.022, 0.44)),
      ),
    );
    glow.push(
      createColoredGeometry(sphereGeometry, 0x88ffee, getModelMatrix(V3(0, 0, 0.32), S3(0.06))),
    );
    for (const [px, py] of [
      [-0.1, 0.1],
      [0.1, 0.1],
      [-0.1, -0.1],
      [0.1, -0.1],
    ]) {
      glow.push(
        createColoredGeometry(
          octahedronGeometry,
          0x33ffdd,
          getModelMatrix(V3(px, py, -0.24), S3(0.026)),
        ),
      );
    }
    cachedEnemyGeometries.set(EnemyType.STALKER, {
      solid: BufferGeometryUtils.mergeGeometries(solid),
      glow: BufferGeometryUtils.mergeGeometries(glow),
    });
  }

  // 11. WEAVER — haloed support elite: emitter orb ringed by a signature
  //    halo, with orbiting nubs that hint at the protective aura.
  {
    const solid: Parts = [];
    const glow: Parts = [];
    solid.push(
      createGradientGeometry(
        icosahedronGeometry,
        0x113322,
        0x66ffaa,
        getModelMatrix(V3(0, 0, 0), S3(0.36)),
      ),
    );
    solid.push(
      createColoredGeometry(sphereGeometry, 0x114433, getModelMatrix(V3(0, 0, 0), S3(0.28))),
    );
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      solid.push(
        createColoredGeometry(
          octahedronGeometry,
          0x338866,
          getModelMatrix(V3(Math.cos(a) * 0.36, 0, Math.sin(a) * 0.36), S3(0.07)),
        ),
      );
    }
    solid.push(
      createColoredGeometry(octahedronGeometry, 0x224433, getModelMatrix(V3(0, 0.32, 0), S3(0.08))),
    );
    solid.push(
      createColoredGeometry(
        octahedronGeometry,
        0x224433,
        getModelMatrix(V3(0, -0.32, 0), S3(0.08)),
      ),
    );
    glow.push(
      createColoredGeometry(
        torusGeometry,
        0x88ffcc,
        getModelMatrix(V3(0, 0, 0), S3(0.5), new THREE.Euler(Math.PI / 2, 0, 0)),
      ),
    );
    glow.push(
      createColoredGeometry(sphereGeometry, 0xccffee, getModelMatrix(V3(0, 0, 0), S3(0.18))),
    );
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      glow.push(
        createColoredGeometry(
          octahedronGeometry,
          0xaaffdd,
          getModelMatrix(V3(Math.cos(a) * 0.4, 0, Math.sin(a) * 0.4), S3(0.05)),
        ),
      );
    }
    cachedEnemyGeometries.set(EnemyType.WEAVER, {
      solid: BufferGeometryUtils.mergeGeometries(solid),
      glow: BufferGeometryUtils.mergeGeometries(glow),
    });
  }
}

const enemySolidMaterials = new Map<string, THREE.MeshStandardMaterial>();
let enemyGlowMaterial: THREE.MeshBasicMaterial | null = null;

export function getEnemySolidMaterial(type: EnemyType): THREE.MeshStandardMaterial {
  let mat = enemySolidMaterials.get(type);
  if (!mat) {
    const EMISSIVE: Partial<Record<EnemyType, number>> = {
      [EnemyType.GLITCH]: 0x00ff88,
      [EnemyType.VIRUS]: 0xff0055,
      [EnemyType.FIREWALL]: 0xff5500,
      [EnemyType.SPITTER]: 0xff44aa,
      [EnemyType.STALKER]: 0x33ffdd,
      [EnemyType.ENFORCER]: 0x00ffcc,
      [EnemyType.COLOSSUS]: 0xffaa00,
      [EnemyType.WARDEN]: 0xd900ff,
      [EnemyType.WEAVER]: 0x66ffaa,
      [EnemyType.HYDRA]: 0xff2244,
      [EnemyType.OVERSEER]: 0xaa44ff,
    };
    // With the env map lighting metals properly (medium+ tiers), armor can be
    // metallic again; without it (low tier) high metalness renders near-black.
    const tier = getQualityProfile().tier;
    const envLit = tier !== 'low';
    // Bloom (HIGH tier + desktop only) is what turns the faint solid emissive
    // into the neon look — it amplifies the emissive/glow into a bright halo.
    // Mobile never gets bloom (capped at medium tier, and bloom is desktop-only),
    // so with only a 0.15 wash the enemies render as near-black matte on the dark
    // arena and read as INVISIBLE. Where there's no bloom, self-light the body so
    // every enemy is clearly visible on its own.
    const hasBloom = tier === 'high' && !isMobile;
    mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.45,
      metalness: envLit ? 0.5 : 0.15,
      emissive: new THREE.Color(EMISSIVE[type] ?? 0x000000),
      emissiveIntensity: type === EnemyType.OVERSEER ? 0.11 : hasBloom ? 0.15 : 0.7,
    });
    enemySolidMaterials.set(type, mat);
  }
  return mat;
}

/** One shared additive material for every glow layer — hues live in vertex colors. */
export function getEnemyGlowMaterial(): THREE.MeshBasicMaterial {
  if (!enemyGlowMaterial) {
    enemyGlowMaterial = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
  }
  return enemyGlowMaterial;
}
