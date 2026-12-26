import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { LevelConfig } from '../core/LevelData';

const TURN = Math.PI * 2;

/** The radial seams and eight inlaid conduits point back to spawn. Paint in
 * world units so shadows and hazard trim line up with the collision shapes
 * at either texture resolution. No texture work or random draws during play. */
export function makeCoreDeck(level: LevelConfig, low: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = low ? 1024 : 2048;
  const c = canvas.getContext('2d')!;
  const size = level.mapWidth;
  const half = size / 2;
  c.translate(canvas.width / 2, canvas.height / 2);
  c.scale(canvas.width / size, canvas.height / size);
  c.fillStyle = '#06091b';
  c.fillRect(-half, -half, size, size);

  function arc(r: number, a: number, b: number, w: number, color: string) {
    c.lineWidth = w;
    c.strokeStyle = color;
    c.beginPath();
    c.arc(0, 0, r, a, b);
    c.stroke();
  }
  function glow(x: number, y: number, radius: number, color: string) {
    const light = c.createRadialGradient(x, y, 0, x, y, radius);
    light.addColorStop(0, color);
    light.addColorStop(1, color.slice(0, 7) + '00');
    c.fillStyle = light;
    c.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
  }
  function path(color: string, w: number, ...points: number[]) {
    c.strokeStyle = color;
    c.lineWidth = w;
    c.beginPath();
    c.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) c.lineTo(points[i], points[i + 1]);
    c.stroke();
  }
  function rect(color: string, x: number, y: number, w: number, h: number) {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  }

  // One chamfered plate per sector. Stagger the joints from one course
  // to the next. The lacquer has a cool upper bevel and a recessed lower lip.
  function sector(inner: number, outer: number, angle: number, index: number) {
    c.save();
    const a = angle * 0.5 - 0.07 / inner;
    const cut = 0.31;
    const face = c.createLinearGradient(inner, -2, outer, 3);
    face.addColorStop(0, ['#262942', '#232342', '#202541', '#20263f'][index % 4]);
    face.addColorStop(1, ['#111429', '#15172f', '#10182e'][index % 3]);
    c.beginPath();
    c.arc(0, 0, outer, -a + cut / outer, a - cut / outer);
    c.lineTo((outer - cut) * Math.cos(a), (outer - cut) * Math.sin(a));
    c.lineTo((inner + cut) * Math.cos(a), (inner + cut) * Math.sin(a));
    c.arc(0, 0, inner, a - cut / inner, -a + cut / inner, true);
    c.lineTo((inner + cut) * Math.cos(a), -(inner + cut) * Math.sin(a));
    c.lineTo((outer - cut) * Math.cos(a), -(outer - cut) * Math.sin(a));
    c.closePath();
    c.fillStyle = face;
    c.fill();
    c.lineWidth = 0.1;
    c.strokeStyle = '#35405a';
    c.stroke();
    c.clip();

    arc(outer - 0.17, -a, a, 0.14, '#090e22');
    arc(inner + 0.15, -a, a, 0.08, '#485071');
    const width = Math.sin(a) * (outer - 2);
    if (index % 4 === 0) {
      // Sloping heat vents with a narrow highlight on the outside edge.
      const x = outer - 3.9;
      for (let j = 0; j < 6; j++) {
        const slot = x + j * 0.35;
        path('#070c20', 0.19, slot, -0.56, slot + 0.3, 0.56);
        path('#343d5d', 0.06, slot + 0.13, -0.56, slot + 0.43, 0.56);
      }
    } else if (index % 4 === 1) {
      const stop = outer - 1.7;
      for (const d of [-0.15, 0.15]) {
        path(
          '#39406b',
          0.085,
          inner + 0.35,
          -0.2 + d,
          inner + 2.1,
          -0.2 + d,
          inner + 3,
          0.7 + d,
          stop,
          0.7 + d,
        );
        rect('#545782', stop, 0.6 + d, 0.19, 0.19);
      }
    } else if (index % 4 === 2) {
      path(
        '#394260',
        0.085,
        outer - 1.1,
        -0.5,
        outer - 1.1,
        -width * 0.63,
        outer - 2,
        -width * 0.63 - 0.9,
        outer - 3.2,
        -width * 0.63 - 0.9,
      );
      path('#13182e', 0.2, outer - 4, 1.14, outer - 3.25, 0.39, outer - 2, 0.39);
      rect('#48487b', outer - 2, 0.29, 0.2, 0.2);
    }
    for (const s of [-1, 1]) {
      const x = (outer - 0.65) * Math.cos(a);
      const y = s * ((outer - 0.65) * Math.sin(a) - 0.56);
      rect('#080d1e', x - 0.12, y - 0.12, 0.24, 0.24);
      rect('#465277', x - 0.12, y + 0.12, 0.24, 0.07);
    }
    if (index % 3 === 0) {
      const gold = index % 5 === 0;
      const r = outer - 0.58,
        t = Math.min(a * 0.55, 1.4 / r);
      arc(r, -t - 0.26 / r, t + 0.26 / r, 0.36, '#060919');
      glow(r, 0, 2.5, gold ? '#ffae453b' : '#8851ff4e');
      arc(r, -t, t, 0.13, gold ? '#ffc25c' : '#9b80ef');
      arc(r, -t - 0.3 / r, -t - 0.14 / r, 0.13, '#b8addd');
    }
    c.restore();
  }

  for (let ring = 0; ring < 13; ring++) {
    const inner = 4 + ring * 7.8,
      outer = inner + 7.64;
    const count = 8 + ring * 4;
    const step = TURN / count;
    for (let i = 0; i < count; i++) {
      const mid = (i + 0.5 + (ring % 2) * 0.5) * step;
      if (inner * Math.max(Math.abs(Math.cos(mid)), Math.abs(Math.sin(mid))) > half + 6) continue;
      c.save();
      c.rotate(mid);
      sector(inner, outer, step, ring * 13 + i * 7);
      c.restore();
    }
  }

  // Wide radial cable channels with socket covers and inset chevrons.
  for (let i = 0; i < 8; i++) {
    c.save();
    c.rotate((i * TURN) / 8);
    for (const s of [-1, 1]) {
      const line = [
        3.4,
        s * 0.58,
        20,
        s * 0.58,
        23,
        s * 3.58,
        47,
        s * 3.58,
        49,
        s * 5.58,
        76,
        s * 5.58,
      ];
      path('#080c1f', 0.42, ...line);
      path(i % 2 ? '#52427e' : '#45507a', 0.11, ...line);
      path('#303256', 0.09, 3.5, s * 0.97, 19.7, s * 0.97, 22.7, s * 3.97, 45, s * 3.97);
    }
    path('#0c1025', 0.85, 3.5, 0, 19.95, 0);
    for (const x of [6.1, 13.9, 29, 44, 59]) {
      for (const d of [0, 0.49])
        path(i % 2 ? '#8874ba' : '#927243', 0.16, x + d + 0.37, -0.3, x + d, 0, x + d + 0.37, 0.3);
    }
    for (const x of [9.25, 17.2]) {
      rect('#090c20', x, -0.94, 0.5, 1.88);
      rect('#424267', x + 0.06, -0.94, 0.34, 1.88);
      rect('#131932', x + 0.15, -0.52, 0.17, 1.04);
    }
    c.restore();
  }

  // Recessed iris in the central platform. Keep this broken outline well
  // inside the radius of a live orbital strike, whose outline is solid red.
  glow(0, 0, 12, '#4e379d3b');
  arc(1.98, 0, TURN, 3.96, '#0a0e25');
  arc(3.87, 0, TURN, 0.11, '#515372');
  arc(3.52, 0, TURN, 0.34, '#222948');
  arc(2.97, 0, TURN, 0.23, '#352762');
  arc(2.92, 0, TURN, 0.09, '#ac84f7');
  arc(2.69, 0, TURN, 0.07, '#504a83');
  arc(1.33, 0, TURN, 2.5, '#17192e');
  for (let i = 0; i < 32; i++) {
    const a = (i * TURN) / 32;
    arc(3.52, a + 0.025, a + 0.17, 0.15, i % 4 ? '#695598' : '#d0a35d');
    if (i % 4 === 0) arc(2.32, a - 0.27, a + 0.27, 0.1, '#6d5198');
  }
  c.save();
  c.rotate(Math.PI / 4);
  for (const r of [0.89, 1.14]) {
    c.strokeStyle = '#55457c';
    c.lineWidth = 0.09;
    c.strokeRect(-r, -r, r * 2, r * 2);
  }
  c.restore();
  glow(0, 0, 5.5, '#7946c73b');

  for (const o of level.obstacles) {
    if (o.id.startsWith('core_')) {
      c.save();
      c.translate(o.x, o.z);
      const w = o.width,
        h = o.depth;
      const x = w / 2,
        z = h / 2;
      glow(0, 0, Math.max(w, h) * 0.83, '#6d30b84c');
      for (let j = 5; j > 0; j--) {
        const d = j * 0.29;
        rect('#03051a29', -x - d, -z - d + 0.22, w + 2 * d, h + 2 * d);
      }
      c.lineWidth = 0.09;
      c.strokeStyle = '#7558a3';
      c.strokeRect(-x - 0.43, -z - 0.43, w + 0.86, h + 0.86);
      for (const sx of [-1, 1])
        for (const sz of [-1, 1]) {
          c.save();
          c.scale(sx, sz);
          path('#d99958', 0.13, x - 0.67, z + 0.43, x + 0.43, z + 0.43, x + 0.43, z - 0.67);
          for (let j = 0; j < 3; j++)
            path('#79583f', 0.13, x - 0.52 + j * 0.3, z + 0.71, x - 0.29 + j * 0.3, z + 0.98);
          c.restore();
        }
      c.restore();
    } else if (o.id.startsWith('wall_')) {
      glow(o.x, o.z, 36, '#7a37af23');
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 2;
  const material = new THREE.MeshLambertMaterial({ map: tex, color: 0xd9d8f5 });
  return new THREE.Mesh(new THREE.PlaneGeometry(size, size), material);
}

/** The four capacitor towers and four server racks have the same footprints
 * as their colliders. Static castings share one lit draw, small inset lamps
 * and the exposed crystal facets share one unlit draw, including on mobile. */
export function makeCoreBanks(level: LevelConfig) {
  const metal: THREE.BufferGeometry[] = [],
    light: THREE.BufferGeometry[] = [];
  const group = new THREE.Group();
  group.name = 'core-banks';
  const shell = 0x1a223b,
    frame = 0x364464,
    lip = 0x67769a,
    ink = 0x080e20;
  const violet = 0xc287ff,
    gold = 0xffbc61;
  const rgb = new THREE.Color();

  for (const block of level.obstacles) {
    if (!block.id.startsWith('core_')) continue;
    const { x, z, width: w, depth: d } = block;
    function prism(geometry: THREE.BufferGeometry, tint: number, glow = false, gem = false) {
      const { position, normal } = geometry.attributes;
      // Polyhedra have split face vertices. Use an identity index to include
      // them in the same batch as indexed planes, boxes and cylinders.
      if (!geometry.index) geometry.setIndex(Array.from({ length: position.count }, (_, i) => i));
      const attr = new Float32Array(position.count * 3);
      for (let i = 0; i < position.count; i++) {
        rgb.setHex(tint);
        if (gem) {
          const t = position.getY(i) - 4.47;
          if (t > 0.5) rgb.setHex(0xf0e4ff);
          else if (t < -0.5) rgb.setHex(0x431b80);
          else if (normal.getX(i) > 0) rgb.setHex(normal.getZ(i) > 0 ? 0x5721c6 : 0xa575f4);
          else rgb.setHex(normal.getZ(i) > 0 ? 0x894cf3 : 0xc39cff);
        } else if (!glow) {
          // Contact shade at the foot and a cool glint on upward facets.
          const height = Math.min(1, Math.max(0, position.getY(i) / 2.3));
          rgb.multiplyScalar((0.58 + 0.42 * height) * (0.77 + 0.23 * Math.max(0, normal.getY(i))));
        }
        rgb.toArray(attr, i * 3);
      }
      geometry.setAttribute('color', new THREE.BufferAttribute(attr, 3));
      geometry.translate(x, 0, z);
      (glow ? light : metal).push(geometry);
    }

    // Slightly tapered shoulders and dark vertical returns give the cases a
    // readable edge from above without adding a separate bevel mesh.
    function box(
      a: number,
      b: number,
      c: number,
      width: number,
      height: number,
      depth: number,
      tint: number,
      inset = 0,
    ) {
      const part = new THREE.BoxGeometry(width, height, depth);
      if (inset) {
        const p = part.attributes.position;
        for (let i = 0; i < p.count; i++)
          if (p.getY(i) > 0) {
            p.setX(i, p.getX(i) * (1 - (2 * inset) / width));
            p.setZ(i, p.getZ(i) * (1 - (2 * inset) / depth));
          }
        part.computeVertexNormals();
      }
      prism(part.translate(a, b, c), tint);
    }
    function strip(
      a: number,
      b: number,
      c: number,
      width: number,
      depth: number,
      tint: number,
      glow = false,
      angle = 0,
    ) {
      prism(
        new THREE.PlaneGeometry(width, depth)
          .rotateX(-Math.PI / 2)
          .rotateY(angle)
          .translate(a, b, c),
        tint,
        glow,
      );
    }

    box(0, 0.22, 0, w, 0.44, d, shell, 0.06);
    prism(new THREE.BoxGeometry(w - 0.12, 0.13, d - 0.12).translate(0, 0.48, 0), 0x9f56ee, true);
    box(0, 1.18, 0, w - 0.3, 1.4, d - 0.3, 0x232b46);
    box(0, 1.95, 0, w - 0.1, 0.18, d - 0.1, lip, 0.12);
    strip(0, 2.05, 0, w - 0.48, d - 0.48, shell);

    // Corner braces and narrow side vents give the tall vertical faces
    // a visible return when the camera approaches from either side.
    for (const sx of [-1, 1])
      for (const sz of [-1, 1])
        box(sx * (w / 2 - 0.27), 1.16, sz * (d / 2 - 0.24), 0.4, 1.31, 0.38, frame, 0.04);
    for (let i = 0; i < 4; i++) {
      const angle = (i * Math.PI) / 2;
      const span = (i % 2 ? d : w) - 1.34,
        depth = (i % 2 ? w : d) / 2 - 0.15;
      const slots = Math.round(span / 1.7);
      const vent = (
        offset: number,
        height: number,
        width: number,
        thickness: number,
        tint: number,
        side: number,
      ) => {
        const plane = new THREE.PlaneGeometry(width, thickness)
          .translate(offset, height, depth + side)
          .rotateY(angle);
        prism(plane, tint, true);
      };
      vent(0, 1.12, span, 0.65, ink, 0.01);
      for (let j = 0; j < slots; j++) {
        const step = span / slots;
        vent(
          (j - (slots - 1) / 2) * step,
          1.14,
          step * 0.7,
          0.14,
          j % 3 === 1 ? 0x8661c6 : 0x393d69,
          0.02,
        );
      }
    }

    if (w === d) {
      // Four bolted restraints, inset amber tabs and dark surrounds.
      for (const sx of [-1, 1])
        for (const sz of [-1, 1]) {
          const u = sx * 2.2,
            v = sz * 2.2;
          box(u, 2, v, 0.96, 1, 0.96, frame, 0.08);
          strip(u, 2.51, v, 0.68, 0.68, ink);
          strip(u, 2.52, v, 0.42, 0.42, gold, true, Math.PI / 4);
          strip(u, 2.53, v, 0.2, 0.2, 0x713622, false, Math.PI / 4);
          strip(u * 0.65, 2.07, sz * 2.57, 0.59, 0.13, 0x89653e, true);
          strip(sx * 2.57, 2.07, v * 0.65, 0.13, 0.59, 0x89653e, true);
        }
      for (let j = 0; j < 3; j++) {
        const radius = 2.16 - j * 0.25,
          y = 2.25 + j * 0.63;
        prism(
          new THREE.CylinderGeometry(radius, radius + 0.27, 0.52, 8).translate(0, y, 0),
          j === 1 ? frame : 0x2b3554,
        );
        prism(
          new THREE.CylinderGeometry(radius - 0.06, radius - 0.06, 0.1, 8).translate(
            0,
            y + 0.31,
            0,
          ),
          j === 1 ? 0x6c4ebb : violet,
          true,
        );
        // Octagonal edge lights are visible even when looking straight down.
        prism(
          new THREE.RingGeometry(radius - 0.01, radius + 0.09, 8)
            .rotateX(-Math.PI / 2)
            .translate(0, y + 0.27, 0),
          j === 1 ? 0x7754b4 : 0x9074cd,
          true,
        );
      }
      // Recess the crystal into a dark upper collar so its shape stays
      // visible in the high-quality bloom pass.
      prism(new THREE.CircleGeometry(1.5, 8).rotateX(-Math.PI / 2).translate(0, 3.89, 0), ink);
      prism(
        new THREE.RingGeometry(0.92, 1.05, 16).rotateX(-Math.PI / 2).translate(0, 3.9, 0),
        0xa571ff,
        true,
      );
      prism(
        new THREE.OctahedronGeometry(1.03).rotateY(0.45).translate(0, 4.47, 0),
        violet,
        true,
        true,
      );
      for (const tilt of [-1, 1]) {
        const loop = new THREE.TorusGeometry(1.55, 0.043, 4, 32);
        prism(
          loop
            .rotateX(Math.PI / 2 + tilt * 0.52)
            .rotateY(0.58)
            .translate(0, 4.56, 0),
          tilt > 0 ? 0xb77aff : 0xd8a359,
          true,
        );
      }
    } else {
      // Seven cabinets along either axis. Keep the centre unit higher and
      // lighter. A few illuminated vents are broken up by inactive slots.
      const horizontal = w > d;
      for (let i = -3; i <= 3; i++) {
        const a = horizontal ? i * 2.03 : 0,
          b = horizontal ? 0 : i * 2.03;
        const h = 2.75 + (i === 0 ? 0.36 : 0);
        const panel = (
          u: number,
          v: number,
          width: number,
          depth: number,
          tint: number,
          glow = false,
          rise = 0,
        ) =>
          strip(
            a + (horizontal ? u : v),
            h + 0.75 + rise,
            b + (horizontal ? v : u),
            horizontal ? width : depth,
            horizontal ? depth : width,
            tint,
            glow,
          );
        box(
          a,
          h,
          b,
          horizontal ? 1.82 : 3.05,
          1.45,
          horizontal ? 3.05 : 1.82,
          i === 0 ? lip : frame,
          0.09,
        );
        panel(0, 0, 1.53, 2.72, ink);
        for (let dot = -2; dot <= 2; dot++) {
          const active = (dot + i) % 3 === 0;
          const tint = active ? (i === 0 ? gold : violet) : 0x343454;
          panel(0, dot * 0.425, 1.11, 0.24, tint, true, 0.01);
          panel(-0.43, dot * 0.425, 0.08, 0.24, ink, true, 0.015);
        }
        for (const sign of [-1, 1]) {
          panel(0.65 * sign, 0, 0.07, 2.22, i === 0 ? 0x936745 : lip, false, 0.01);
          panel(
            -0.28 * sign,
            1.19 * sign,
            0.49,
            0.1,
            Math.abs(i) === 3 ? gold : 0x677bd3,
            true,
            0.01,
          );
          panel(0.35 * sign, 1.19 * sign, 0.12, 0.1, 0xb598ff, true, 0.01);
        }
      }
    }
  }
  for (const parts of [metal, light]) {
    const lit = parts === metal;
    const mat = lit
      ? new THREE.MeshStandardMaterial({
          vertexColors: true,
          metalness: 0.32,
          roughness: 0.57,
          envMapIntensity: 0.13,
        })
      : new THREE.MeshBasicMaterial({ vertexColors: true });
    const mesh = new THREE.Mesh(mergeGeometries(parts), mat);
    mesh.name = lit ? 'core-frames' : 'core-lights';
    mesh.receiveShadow = lit;
    group.add(mesh);
    for (const item of parts) item.dispose();
  }
  return group;
}
