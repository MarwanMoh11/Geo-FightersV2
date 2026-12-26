import * as THREE from 'three';
import type { LevelConfig } from '../core/LevelData';

type Paint = CanvasRenderingContext2D;

/** Static surface art. One bake at level load, with no network or frame work. */
function bake(width: number, height: number, paint: (ctx: Paint) => void, scale = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  paint(ctx);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 2;
  return texture;
}

function stroke(ctx: Paint, style: string, width: number, points: number[]) {
  ctx.beginPath();
  ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.stroke();
}

function glow(ctx: Paint, x: number, y: number, rx: number, ry: number, color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, color);
  g.addColorStop(1, color.slice(0, 7) + '00');
  ctx.fillStyle = g;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

/** A milled plate, with an upper bevel, a lower lip and recessed fittings.
 * Large plates carry a pair of etched bus lines, small ones an access vent. */
function plate(ctx: Paint, x: number, y: number, w: number, h: number, id: number) {
  ctx.save();
  ctx.translate(x, y);
  const c = id % 3 === 0 ? 15 : 7;
  const face = ctx.createLinearGradient(0, 0, w * 0.4, h);
  face.addColorStop(0, ['#1e3551', '#1c304a', '#1c3651', '#1c324b'][id % 4]);
  face.addColorStop(1, ['#112036', '#13233b', '#172940'][id % 3]);
  const edge = [2, h - c, 2, c, c, 2, w - 5, 2, w - 2, 5];
  ctx.beginPath();
  ctx.moveTo(edge[0], edge[1]);
  for (let i = 2; i < edge.length; i += 2) ctx.lineTo(edge[i], edge[i + 1]);
  ctx.lineTo(w - 2, h - c);
  ctx.lineTo(w - c, h - 2);
  ctx.lineTo(c, h - 2);
  ctx.closePath();
  ctx.fillStyle = face;
  ctx.fill();
  // A few alignment marks break up reflections on the larger surfaces.
  if (w > 150) {
    ctx.fillStyle = '#6a9abb1a';
    for (let a = 38; a < w - 18; a += 36)
      for (let b = 38; b < h - 18; b += 36) {
        ctx.fillRect(a - 3, b, 7, 1);
        ctx.fillRect(a, b - 3, 1, 7);
      }
  }
  stroke(ctx, '#2b4663', 1.6, edge);
  stroke(ctx, '#0b192b', 2, [w - 3, 6, w - 3, h - c, w - c, h - 3, c, h - 3, 3, h - c]);

  // Small dark countersinks in the two opposite corners.
  for (const [px, py] of [
    [12, h - 13],
    [w - 12, 13],
  ]) {
    ctx.fillStyle = '#0a1728';
    ctx.fillRect(px - 2, py - 2, 5, 5);
    ctx.fillStyle = '#2b4159';
    ctx.fillRect(px - 2, py + 3, 5, 1);
  }
  if (id % 4 === 1 || id % 5 === 2) {
    ctx.translate(w, h);
    ctx.rotate(Math.PI);
  }
  if (w >= 210 && id % 3 !== 1) {
    const y0 = h * (id % 2 === 0 ? 0.69 : 0.51);
    for (const d of [0, 6]) {
      const end = w * (id % 2 === 0 ? 0.74 : 0.57) - d;
      stroke(ctx, '#29536c', 1.6, [
        4,
        y0 + d,
        50 + d,
        y0 + d,
        84 + d,
        y0 + d - 34,
        end,
        y0 + d - 34,
      ]);
      ctx.fillStyle = '#35627a';
      ctx.fillRect(end - 2, y0 + d - 36, 4, 4);
    }
  } else if (id % 3 === 0) {
    for (let u = 0; u < 6; u++) {
      const a = w - 25 - 7 * u;
      stroke(ctx, '#0c1b30', 4, [a, h - 33, a - 8, h - 17]);
      stroke(ctx, '#32445c', 1, [a + 2, h - 33, a - 6, h - 17]);
    }
  }
  if (id % 4 === 0) {
    const mid = w * 0.42;
    ctx.fillStyle = '#081426';
    ctx.fillRect(mid - 26, 5, 52, 9);
    glow(ctx, mid, 10, 65, 36, '#009ddb49');
    ctx.fillStyle = '#35b6d6';
    ctx.fillRect(mid - 17, 8, 34, 3);
    ctx.fillRect(mid + 20, 8, 3, 3);
  } else if (id % 4 === 2) {
    stroke(ctx, '#34506b', 2, [20, 24, 27, 17, 55, 17]);
    stroke(ctx, '#324e66', 2, [w - 24, h - 46, w - 24, h - 27, w - 33, h - 18, w - 65, h - 18]);
  }
  ctx.restore();
}

function deckTexture(level: LevelConfig, low: boolean) {
  const map = bake(
    1024,
    1024,
    (ctx) => {
      ctx.fillStyle = '#071325';
      ctx.fillRect(0, 0, 1024, 1024);
      // The seams of adjacent rows never meet. Authored placement also keeps
      // decorative variation independent from the run's seeded random stream.
      const courses = [
        [158, 196, 312, 138, 218, 160],
        [202, 288, 164, 208, 364],
        [170, 165, 234, 295, 144, 186],
        [142, 246, 317, 180, 281],
        [198, 153, 220, 153, 311, 187],
        [154, 282, 181, 237, 324],
      ];
      let y = 0,
        id = 0;
      for (const [h, ...widths] of courses) {
        let x = 0;
        for (const w of widths) {
          plate(ctx, x, y, w, h, id++);
          x += w;
        }
        y += h;
      }
      // Broken horizontal highlights keep the brushed metal readable at
      // 1:1 and filter out cleanly at the smaller phone mip levels.
      ctx.fillStyle = '#9abacf09';
      for (let n = 1; n < (low ? 600 : 2400); n++) {
        const t = Math.imul(n, 0x9e3779b1) >>> 0;
        ctx.fillRect(t & 1023, (t >>> 10) & 1023, 8 + (t >>> 26), 1);
      }
    },
    low ? 0.5 : 1,
  );
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(level.mapWidth / 38, level.mapHeight / 38);
  return map;
}

/** Use diffuse shading to retain real character shadows without a broad
 * white reflection of the studio environment over the whole playing field.
 * Per-vertex lighting is baked once, including contact shade at structures. */
export function makeDeck(level: LevelConfig, low: boolean) {
  const segments = low ? 20 : 32;
  const geometry = new THREE.PlaneGeometry(level.mapWidth, level.mapHeight, segments, segments);
  const pos = geometry.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const core = level.obstacles.find((o) => o.id === 'statue_base');
  const solids = level.obstacles.filter((o) => o.blocking && !o.id.startsWith('wall_'));
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      z = -pos.getY(i);
    const rim = Math.min(level.mapWidth / 2 - Math.abs(x), level.mapHeight / 2 - Math.abs(z));
    let shade = 0.52 + 0.48 * Math.min(1, rim / 14);
    for (const o of solids) {
      const dx = Math.max(0, Math.abs(x - o.x) - o.width / 2);
      const dz = Math.max(0, Math.abs(z - o.z) - o.depth / 2);
      shade *= 1 - 0.7 * Math.max(0, 1 - (dx * dx + dz * dz) / 30);
    }
    // Pools of cool light from the central reactor and transit lane.
    const reactor = core ? Math.max(0, 1 - Math.hypot(x - core.x, z - core.z) / 20) : 0;
    const rail = Math.max(0, 1 - Math.abs(z) / 9);
    const light =
      shade * (0.91 + 0.17 * Math.sin((x - z) * 0.145) + 0.12 * Math.sin((x + z) * 0.24));
    colors[3 * i] = light * 0.92;
    colors[3 * i + 1] = light * (1.02 + reactor * 0.62 + rail * 0.3);
    colors[3 * i + 2] = light * (1.13 + reactor * 0.4 + rail * 0.34);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return new THREE.Mesh(
    geometry,
    new THREE.MeshLambertMaterial({
      map: deckTexture(level, low),
      vertexColors: true,
    }),
  );
}

/** Recessed guide rails and a pair of staggered eastbound arrows. The two
 * safety lines are painted inward from the exact edges of the hit strip. */
export function trackTexture(width: number, warning: boolean) {
  const map = bake(512, 192, (ctx) => {
    const band = (y: number, h: number, color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, y, 512, h);
    };
    band(0, 192, warning ? '#671531' : '#0b172a');
    for (let x = 0; x < 512; x += 64) {
      ctx.fillStyle = warning ? '#571227' : '#0a1424';
      ctx.fillRect(x, 0, 4, 192);
      ctx.fillStyle = warning ? '#83253e' : '#17263a';
      ctx.fillRect(x + 4, 0, 2, 192);
    }
    for (const sign of [1, -1]) {
      ctx.save();
      if (sign < 0) {
        ctx.translate(0, 192);
        ctx.scale(1, -1);
      }
      const spill = ctx.createLinearGradient(0, 0, 0, 80);
      spill.addColorStop(0, warning ? '#ff28449c' : '#12699c55');
      spill.addColorStop(1, warning ? '#ff285500' : '#1672a800');
      ctx.fillStyle = spill;
      ctx.fillRect(0, 0, 512, 80);
      band(0, 4, warning ? '#ffbdad' : '#4084a6');
      band(5, 15, warning ? '#a01937' : '#0b1c2c');
      for (let x = 0; x < 512; x += 128) {
        for (let i = 0; i < 4; i++) {
          const p = x + 12 + i * 14;
          stroke(ctx, warning ? '#ff796b' : '#967149', 7, [p, 18, p + 7, 7]);
        }
        ctx.fillStyle = warning ? '#fff7d6' : '#35b8dd';
        ctx.fillRect(x + 81, 10, 33, 4);
      }
      band(21, 4, warning ? '#e63c57' : '#2f4660');
      band(32, 14, warning ? '#500f25' : '#050f20');
      band(34, 3, warning ? '#f24c59' : '#476179');
      band(37, 5, warning ? '#b12642' : '#283e56');
      band(51, 2, warning ? '#c82845' : '#21415d');
      ctx.restore();
    }
    for (const x of [128, 384]) {
      for (const d of [-12, 10]) {
        stroke(ctx, warning ? '#ffb597' : '#2b526b', 8, [
          x + d - 8,
          74,
          x + d + 10,
          96,
          x + d - 8,
          118,
        ]);
      }
    }
  });
  map.wrapS = THREE.RepeatWrapping;
  map.repeat.x = width / 16;
  map.offset.x = 0.5 - map.repeat.x / 2;
  return map;
}

/** Survey marks, segmented conducting loops and spill from the core. */
export function reactorSeal(low: boolean) {
  return bake(
    512,
    512,
    (ctx) => {
      ctx.translate(256, 256);
      glow(ctx, 0, 0, 256, 256, '#008eca76');
      const arc = (radius: number, width: number, color: string, start = 0, end = 2 * Math.PI) => {
        ctx.beginPath();
        ctx.arc(0, 0, radius, start, end);
        ctx.lineWidth = width;
        ctx.strokeStyle = color;
        ctx.stroke();
      };
      arc(153, 64, '#07142991');
      arc(124, 15, '#091628');
      arc(132, 2, '#29779b');
      arc(184, 13, '#071424');
      arc(190, 2, '#23546e');
      arc(218, 2, '#295a75');
      for (let i = 0; i < 12; i++) {
        arc(122, 5, '#269dba', 0.035, 0.48);
        arc(183, 4, i % 3 === 0 ? '#53cee4' : '#19839f', 0.025, 0.493);
        arc(203, 8, '#1f4962', 0.04, 0.19);
        if (i % 3 === 0) {
          glow(ctx, 210, 0, 46, 52, '#00b5f63f');
          arc(216, 6, '#42b9d1', -0.096, 0.096);
        }
        for (let j = 0; j < 6; j++) {
          arc(198, j === 0 ? 15 : 6, '#386580', 0.0873 * j, 0.0873 * j + 0.009);
        }
        ctx.rotate(Math.PI / 6);
      }
    },
    low ? 0.5 : 1,
  );
}

/** Vault trim belongs on the perimeter. Leave dark space over the middle
 * of the structure for the floating breach label and its approach line. */
export function roofTexture(accent: number) {
  const tint = '#' + accent.toString(16).padStart(6, '0');
  return bake(256, 256, (ctx) => {
    const gradient = ctx.createLinearGradient(0, 0, 0, 256);
    gradient.addColorStop(0, '#263b57');
    gradient.addColorStop(1, '#101b30');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = '#071427';
    ctx.lineWidth = 3;
    ctx.strokeRect(17, 17, 222, 222);
    ctx.strokeStyle = tint;
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 252, 252);
    for (let i = 0; i < 4; i++) {
      stroke(ctx, tint + '88', 2, [14, 66, 14, 28, 28, 14, 66, 14]);
      stroke(ctx, '#425f7d', 1, [24, 81, 24, 31, 31, 24, 81, 24]);
      stroke(ctx, '#0a1728', 3, [33, 32, 67, 66, 106, 66]);
      ctx.fillStyle = '#071426';
      ctx.fillRect(77, 6, 102, 10);
      ctx.fillStyle = tint;
      ctx.fillRect(89, 9, 78, 4);
      glow(ctx, 128, 11, 85, 29, tint + '47');
      for (let x = 0; x < 8; x++) stroke(ctx, '#0d1b2e', 5, [94 + x * 10, 47, 103 + x * 10, 31]);
      ctx.translate(256, 0);
      ctx.rotate(Math.PI / 2);
    }
  });
}

/** A soft, directional pool beneath a door or kiosk. Tinted by its material. */
export function entranceSpill() {
  return bake(96, 96, (ctx) => {
    glow(ctx, 48, 24, 48, 72, '#fffffffa');
  });
}

/** Cold-storage cases use ribbed hatches to stand apart from the deck. */
export function caseTexture() {
  return bake(256, 128, (ctx) => {
    ctx.fillStyle = '#0f2134';
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = '#486481';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 252, 124);
    for (let side = 0; side < 2; side++) {
      const surface = ctx.createLinearGradient(0, 8, 0, 119);
      surface.addColorStop(0, '#304c69');
      surface.addColorStop(1, '#1b2c47');
      ctx.fillStyle = surface;
      ctx.fillRect(9, 10, 116, 108);
      for (let x = 20; x < 118; x += 14) {
        stroke(ctx, '#132841', 7, [x, 30, x, 96]);
        stroke(ctx, '#395570', 2, [x + 4, 30, x + 4, 96]);
      }
      ctx.fillStyle = '#167396';
      ctx.fillRect(18, 14, 61, 4);
      for (let i = 0; i < 5; i++) stroke(ctx, '#b7975e', 5, [65 + i * 10, 113, 70 + i * 10, 105]);
      ctx.translate(256, 128);
      ctx.rotate(Math.PI);
    }
  });
}

/** One perimeter segment, tiled lengthwise around the arena. */
export function wallTexture() {
  const map = bake(192, 96, (ctx) => {
    ctx.fillStyle = '#0b1426';
    ctx.fillRect(0, 0, 192, 96);
    const gradient = ctx.createLinearGradient(0, 2, 0, 94);
    gradient.addColorStop(0, '#233b59');
    gradient.addColorStop(0.45, '#253653');
    gradient.addColorStop(1, '#162841');
    ctx.fillStyle = gradient;
    ctx.fillRect(3, 3, 186, 90);
    for (let side = 0; side < 2; side++) {
      stroke(ctx, '#395470', 2, [7, 38, 7, 9, 86, 9]);
      stroke(ctx, '#101b30', 4, [8, 62, 8, 46, 34, 22, 75, 22]);
      ctx.fillStyle = '#0b1526';
      ctx.fillRect(101, 11, 63, 16);
      ctx.fillStyle = '#2f4967';
      for (let x = 108; x <= 158; x += 6) ctx.fillRect(x, 13, 2, 12);
      ctx.fillStyle = '#39789b';
      ctx.fillRect(28, 14, 36, 3);
      ctx.translate(192, 96);
      ctx.rotate(Math.PI);
    }
  });
  map.wrapS = THREE.RepeatWrapping;
  return map;
}
