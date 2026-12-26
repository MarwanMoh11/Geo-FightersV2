import { BufferGeometry, Color, Float32BufferAttribute } from 'three';
import { WEAPONS } from './WeaponRegistry';

// Baked facets, illuminated edges and fading wakes in one vertex-colour mesh.
// The camera looks down on XZ. The contact point is (0,0), +Z is forward.
// Only the fixed catalogue is baked. No geometry depends on pilot upgrades.
type Point = [x: number, z: number, height?: number];
const TAU = Math.PI * 2;
const midnight = 0x0b1031,
  steel = 0x436687,
  white = 0xf4ffff;
const radial = (r: number, a: number): Point => [Math.cos(a) * r, Math.sin(a) * r];

class Stamp {
  private positions: number[] = [];
  private colors: number[] = [];
  private ink = new Color();

  private vertex([x, z, h = 0]: Point, tint: number, alpha: number) {
    const c = this.ink.setHex(tint);
    this.positions.push(x, h, z);
    this.colors.push(c.r, c.g, c.b, alpha);
  }
  tri(t: number, a: Point, b: Point, c: Point, opacity = 1) {
    this.vertex(a, t, opacity);
    this.vertex(b, t, opacity);
    this.vertex(c, t, opacity);
  }
  /** A tapered ribbon. Alpha is interpolated across the entire wake, without
   * emitting a trail of entities or drawing extra translucent passes. */
  line(t: number, a: Point, b: Point, width: number, end = width, alpha = 1, fade = alpha) {
    const x = b[0] - a[0],
      z = b[1] - a[1],
      k = 0.5 / Math.hypot(x, z);
    const dx = -z * k,
      dz = x * k;
    const left: Point = [a[0] - dx * width, a[1] - dz * width, a[2]];
    const right: Point = [a[0] + dx * width, a[1] + dz * width, a[2]];
    const far: Point = [b[0] + dx * end, b[1] + dz * end, b[2]];
    this.vertex(left, t, alpha);
    this.vertex(right, t, alpha);
    this.vertex(far, t, fade);
    this.vertex(left, t, alpha);
    this.vertex(far, t, fade);
    this.vertex([b[0] - dx * end, b[1] - dz * end, b[2]], t, fade);
  }
  arc(t: number, r: number, width: number, start = 0, sweep = TAU, alpha = 1, x = 0, z = 0) {
    const n = Math.max(3, Math.ceil(Math.abs(sweep) * Math.min(8, 2.1 + r)));
    const at = (radius: number, i: number): Point => {
      const a = start + (i * sweep) / n;
      return [x + radius * Math.cos(a), z + radius * Math.sin(a)];
    };
    const inner = r - width * 0.5,
      outer = r + width * 0.5;
    for (let i = 0; i < n; i++) {
      const a = at(inner, i),
        b = at(outer, i),
        c = at(outer, i + 1),
        d = at(inner, i + 1);
      this.tri(t, a, b, c, alpha);
      this.tri(t, a, c, d, alpha);
    }
  }
  disc(t: number, x: number, z: number, r: number, alpha = 1, edge = alpha, segments = 12) {
    const p = (i: number): Point => [
      x + r * Math.cos((TAU * i) / segments),
      z + r * Math.sin((TAU * i) / segments),
    ];
    for (let i = 0; i < segments; i++) {
      this.vertex([x, z], t, alpha);
      this.vertex(p(i), t, edge);
      this.vertex(p(i + 1), t, edge);
    }
  }
  /** Solid faceted head, brighter shoulder, narrow hot central ridge. */
  crystal(t: number, x: number, z: number, w: number, h: number, tilt = 0) {
    const px = Math.cos(tilt),
      pz = Math.sin(tilt);
    const end = (r: number): Point => [x - pz * r, z + px * r];
    const tip = end(h * 0.5),
      tail = end(-h * 0.5);
    const left: Point = [x - px * w * 0.5, z - pz * w * 0.5],
      right: Point = [x + px * w * 0.5, z + pz * w * 0.5];
    const ridge: Point = [x, z, Math.min(0.16, w * 0.24)];
    this.tri(t, left, tip, ridge);
    this.tri(t, left, ridge, tail, 0.78);
    this.tri(t, right, tail, ridge);
    this.tri(white, right, tip, ridge, 0.91);
    this.tri(white, tip, [x - px * w * 0.105, z - pz * w * 0.105, ridge[2]], tail, 0.82);
  }
  v(t: number, x: number, z: number, w: number, h: number, width: number) {
    for (const s of [-1, 1]) this.line(t, [x, z], [x + s * w, z - h], width, width * 0.48);
  }
  tail(t: number, length: number, w: number, x = 0, z = 0) {
    this.line(t, [x, z], [x, z - length], w, 0.018, 0.68, 0);
    this.line(t, [x, z], [x, z - length * 0.65], w * 0.4, 0.01, 0.88, 0);
  }
  finish(name: string) {
    const g = new BufferGeometry();
    g.name = name;
    g.setAttribute('position', new Float32BufferAttribute(this.positions, 3));
    g.setAttribute('color', new Float32BufferAttribute(this.colors, 4));
    g.computeBoundingSphere();
    return g;
  }
}

function pulse(m: Stamp, t: number, radius: number, steps: number) {
  // The rim ends exactly at the hit radius. Per-weapon and pilot area
  // bonuses scale the whole mesh at spawn. Leave the centre open.
  const width = 0.105;
  const outer = radius - width * 0.5;
  for (let i = 0; i < steps; i++) {
    const a = (TAU * i) / steps;
    m.arc(t, outer, width, a, (TAU * 0.71) / steps, 0.82);
    m.line(t, radial(outer * 0.8, a), radial(outer, a), 0.055, width, 0.24, 0.94);
    m.arc(t, outer * 0.6, 0.052, a + (TAU * 0.3) / steps, (TAU * 0.48) / steps, 0.55);
  }
}

function drone(m: Stamp, t: number, swarm: boolean) {
  m.disc(t, 0, 0, 0.8, 0.38, 0);
  for (const s of [-1, 1]) {
    m.line(steel, [s * 0.4, -0.28], [s * 0.4, 0.27], 0.16, 0.13);
    m.line(t, [s * 0.38, 0.23], [s * 0.38, -0.32], 0.15, 0.1, 1, 0.56);
    if (swarm) {
      for (const f of [-1, 1]) {
        m.line(midnight, [0, 0], [s * 0.36, f * 0.32], 0.23);
        m.disc(midnight, s * 0.36, f * 0.32, 0.215);
        m.arc(t, 0.15, 0.09, 0, TAU, 1, s * 0.36, f * 0.32);
      }
    } else m.arc(t, 0.48, 0.085, s * 1.56 - 0.69, 1.38);
  }
  m.disc(midnight, 0, 0, 0.35);
  m.crystal(t, 0, 0, 0.54, 0.67);
  m.disc(white, 0, 0.04, 0.12);
}

function vortex(m: Stamp, t: number, count: number) {
  for (let i = 0; i < count; i++) {
    const a = (TAU * i) / count;
    const tip = radial(0.74, a),
      knee = radial(0.46, a + 0.61);
    m.tri(t, tip, knee, radial(0.21, a + 0.25), 0.9);
    m.tri(white, tip, knee, radial(0.44, a + 0.36), 0.85);
    m.line(t, knee, radial(0.16, a + 1.55), 0.18, 0.08, 0.9, 0.5);
  }
  m.disc(midnight, 0, 0, 0.25);
  m.disc(t, 0, 0, 0.16);
}

function lightning(m: Stamp, t: number, double: boolean) {
  const nodes: Point[] = [
    [0, 0.56],
    [-0.16, 0.04],
    [0.14, 0.09],
    [-0.08, -0.47],
    [0.19, -0.52],
    [0, -1.1],
  ];
  for (let i = 1; i < nodes.length; i++) {
    const a = nodes[i - 1],
      b = nodes[i];
    m.line(t, a, b, 0.28, 0.17, 0.43, 0.27);
    m.line(t, a, b, 0.145, 0.075);
    if (double)
      m.line(
        white,
        [-a[0] + 0.13, a[1] - 0.12],
        [-b[0] + 0.13, b[1] - 0.12],
        0.092,
        0.055,
        0.86,
        0.68,
      );
  }
  m.line(t, [-0.12, 0.05], [-0.44, -0.23], 0.105, 0.035);
  m.line(white, [0.14, 0.09], [0.36, -0.14], 0.095, 0.02);
}

function mine(m: Stamp, t: number, points: number) {
  m.disc(t, 0, 0, 0.82, 0.26, 0);
  for (let i = 0; i < points; i++) {
    const a = (TAU * i) / points;
    m.crystal(t, 0.44 * Math.cos(a), 0.44 * Math.sin(a), 0.2, 0.52, a - Math.PI / 2);
  }
  m.disc(midnight, 0, 0, 0.36);
  // A cool diamond core differentiates friendly mines from warning-red
  // hostile rounds even when their pink accents are nearly identical.
  m.crystal(0x74e9ff, 0, 0, 0.52, 0.58);
  m.crystal(midnight, 0, 0, 0.21, 0.25);
}

/** Each base/evolution pair shares a visual motif but changes silhouette. */
export function bakeShot(name: string, t: number) {
  const m = new Stamp();
  let spin = 0;
  switch (name) {
    case 'pulse_repeater':
    case 'omega_pulse': {
      m.tail(t, 1.22, 0.34);
      m.disc(t, 0, 0, 0.42, 0.48, 0);
      if (name === 'omega_pulse') {
        m.v(t, 0, 0.22, 0.37, 0.51, 0.135);
        m.v(t, 0, -0.11, 0.29, 0.4, 0.085);
      }
      m.line(t, [0, -0.45], [0, 0.22], 0.19, 0.29);
      m.line(white, [0, -0.3, 0.04], [0, 0.23, 0.04], 0.07, 0.155);
      m.crystal(t, 0, 0.18, 0.29, 0.45);
      break;
    }
    case 'monowire_lash':
    case 'nanofiber_guillotine': {
      const evolved = name === 'nanofiber_guillotine';
      const wave = (k: number, s: number): Point => [
        s * 0.19 * Math.sin((k * Math.PI) / 6),
        0.8 - k * 0.2,
      ];
      for (let i = 0; i < 12; i++) {
        const w = 0.154 - i * 0.005;
        m.line(
          t,
          wave(i - 0.055, 1),
          wave(i + 1.055, 1),
          w,
          w - 0.005,
          0.96 - i * 0.046,
          0.96 - (i + 1) * 0.046,
        );
        if (evolved)
          m.line(
            0xffb0ff,
            wave(i - 0.055, -1),
            wave(i + 1.055, -1),
            w * 0.8,
            w * 0.76,
            0.95 - i * 0.04,
            0.95 - (i + 1) * 0.04,
          );
      }
      if (evolved) {
        m.v(t, 0, 0.34, 0.66, 0.66, 0.21);
        m.v(white, 0, 0.39, 0.54, 0.55, 0.07);
      }
      m.crystal(t, 0, 0.66, 0.25, 0.68);
      break;
    }
    case 'smart_rail_needles':
    case 'magnetic_railstorm': {
      m.tail(t, 1.36, 0.21);
      m.crystal(t, 0, 0.02, 0.245, 1.19);
      if (name === 'magnetic_railstorm') {
        for (const s of [-1, 1]) {
          m.line(t, [s * 0.14, 0.15], [s * 0.29, -0.14], 0.12, 0.065);
          m.line(t, [s * 0.29, -0.14], [s * 0.24, -0.64], 0.072, 0.025, 0.95, 0.25);
        }
      } else m.v(t, 0, -0.2, 0.18, 0.28, 0.076);
      break;
    }
    case 'hostile_bolt':
    case 'boss_bolt': {
      // Danger is broad and outlined, distinct from the friendly green pin.
      t = name === 'boss_bolt' ? 0xff443b : 0xff4175;
      m.tail(t, 1.14, 0.51);
      m.disc(t, 0, 0, 0.76, 0.57, 0);
      m.disc(0x350524, 0, 0, 0.41);
      m.arc(t, 0.32, 0.125);
      m.v(t, 0, 0.6, 0.39, 0.47, 0.15);
      m.crystal(0xffaf71, 0, 0, 0.38, 0.53);
      if (name === 'boss_bolt') m.v(0xff6b61, 0, -0.19, 0.41, 0.38, 0.14);
      break;
    }
    case 'emp_pulse_node':
      pulse(m, 0x809bff, WEAPONS[name].explodeRadius, 4);
      spin = 1.1;
      break;
    case 'blackout_field':
      pulse(m, 0x6d71ff, WEAPONS[name].explodeRadius, 8);
      spin = -1.4;
      break;
    case 'signal_hijacker':
      pulse(m, t, WEAPONS[name].explodeRadius, 3);
      spin = 0.6;
      break;
    case 'cryo_foam_disperser': {
      m.tail(t, 1.09, 0.46);
      for (const [x, z, r] of [
        [0, 0.09, 0.36],
        [-0.32, -0.11, 0.2],
        [0.25, -0.29, 0.22],
        [-0.06, -0.5, 0.135],
      ]) {
        m.disc(0x2873cc, x, z, r);
        m.disc(t, x, z, r * 0.79, 0.86);
        m.disc(white, x - r * 0.25, z + r * 0.29, r * 0.35);
      }
      break;
    }
    case 'thermal_collapse': {
      for (let i = 0; i < 6; i++) {
        const a = (i * TAU) / 6;
        m.crystal(t, 0.32 * Math.cos(a), 0.32 * Math.sin(a), 0.2, 0.67, a - Math.PI / 2);
      }
      m.disc(white, 0, 0, 0.155);
      spin = 1.8;
      break;
    }
    case 'drone_halo':
      drone(m, t, false);
      break;
    case 'swarm_intelligence':
      drone(m, t, true);
      break;
    case 'photon_blades': {
      const p = (j: number, z: number): Point => [(j - 8) * 0.12, z - 0.46 * ((j - 8) / 8) ** 2];
      for (let i = 0; i < 16; i++) {
        const size = 0.04 + 0.28 * Math.sin(((i + 0.5) * Math.PI) / 16);
        m.line(0x4de0ff, p(i - 0.05, 0), p(i + 1.05, 0), size);
        m.line(t, p(i - 0.05, 0.064), p(i + 1.05, 0.064), size * 0.43);
      }
      m.crystal(0xb9ecff, 0, 0, 0.35, 0.6);
      break;
    }
    case 'photon_curtain': {
      // Ten tiles close the exact five-unit orbit. Slightly overlap their
      // end caps to avoid a subpixel seam as the ring rotates.
      const start = Math.PI * 0.399,
        sweep = Math.PI * 0.202;
      m.arc(0x68daff, 5, 0.2, start, sweep, 0.96, 0, -5);
      m.arc(white, 5.035, 0.083, start, sweep, 0.92, 0, -5);
      for (let j = 0; j < 4; j++)
        m.arc(0x8fb8ff, 4.8, 0.072, start + (sweep * j) / 4, sweep * 0.19, 0.84, 0, -5);
      m.crystal(0xb9ecff, 0, 0, 0.36, 0.58);
      break;
    }
    case 'neural_cascade': {
      m.tail(t, 1.51, 0.28);
      for (let i = 0; i < 3; i++) {
        const a = (i * TAU) / 3 + Math.PI / 2;
        const b = radial(0.4, a);
        m.line(t, [0, 0], b, 0.125);
        m.disc(t, b[0], b[1], 0.138);
      }
      m.disc(midnight, 0, 0, 0.26);
      m.disc(0xffdd80, 0, 0, 0.17);
      break;
    }
    case 'overclock_engine': {
      m.tail(t, 1.31, 0.55);
      for (const s of [-1, 1]) m.tri(t, [0, 0.19], [s * 0.3, -0.1], [s * 0.34, -0.79], 0.86);
      m.crystal(0xffb021, 0, 0.02, 0.47, 0.85);
      break;
    }
    case 'runaway_singularity': {
      m.disc(t, 0, 0, 0.77, 0.64, 0);
      m.disc(midnight, 0, 0, 0.36);
      m.arc(0xffaa41, 0.34, 0.13);
      for (let i = 0; i < 3; i++) m.arc(t, 0.52, 0.095, (i * TAU) / 3, 1.27);
      spin = -4.2;
      break;
    }
    case 'memory_leak':
    case 'heap_overflow': {
      const evolved = name === 'heap_overflow';
      const light = evolved ? 0xe2a4ff : 0xc380ff;
      m.tail(t, 1.1, 0.46);
      for (let i = 0; i < (evolved ? 3 : 1); i++) {
        const z = 0.2 - i * 0.29;
        m.line(t, [-0.34, z], [0.34, z], evolved ? 0.22 : 0.61);
        m.line(light, [-0.34, z + 0.07], [0.34, z + 0.07], 0.085);
      }
      for (const s of [-1, 1]) m.line(light, [0.42 * s, -0.37], [0.42 * s, -0.56], 0.18);
      if (!evolved) m.line(white, [-0.23, 0.39], [0.04, 0.39], 0.093);
      break;
    }
    case 'arc_splitter':
      lightning(m, t, false);
      break;
    case 'tesla_matrix':
      lightning(m, t, true);
      break;
    case 'void_mortar':
    case 'event_horizon': {
      m.disc(0x9755ff, 0, 0, 0.76, 0.54, 0);
      m.disc(midnight, 0, 0, 0.42);
      m.arc(0xaf79ff, 0.38, 0.13);
      if (name === 'void_mortar') {
        m.tail(t, 1.16, 0.34, 0, -0.32);
        m.crystal(t, 0, 0, 0.46, 0.6);
      } else {
        m.arc(0xe2b2ff, 0.55, 0.09, 0, 2.6);
        m.arc(t, 0.6, 0.12, Math.PI, 2.93);
        m.line(0xb49cff, [-0.8, -0.17], [0.8, 0.17], 0.065);
        spin = 2.4;
      }
      break;
    }
    case 'gale_rotor':
      vortex(m, t, 3);
      spin = 5.5;
      break;
    case 'cyclone_core':
      vortex(m, 0x56efcc, 5);
      spin = -4.1;
      break;
    case 'beam_lancer':
    case 'prism_array': {
      m.tail(t, 2.43, 0.22, 0, 0.68);
      m.line(t, [0, -1.09], [0, 0.79], 0.13, 0.22, 0.51, 1);
      m.line(white, [0, -0.39], [0, 0.97], 0.093, 0.055);
      if (name === 'prism_array') {
        m.line(0x4cefff, [-0.22, -1.03], [0, 0.78], 0.115, 0.06, 0.43, 0.98);
        m.line(0xff65cd, [0.22, -1.03], [0, 0.78], 0.115, 0.06, 0.43, 0.98);
        m.crystal(t, 0, 0.17, 0.49, 0.64);
      } else m.crystal(t, 0, 0.47, 0.33, 1.17);
      break;
    }
    case 'shard_mines':
      mine(m, t, 4);
      spin = 0.65;
      break;
    case 'fission_lattice':
      mine(m, t, 6);
      spin = -0.94;
      break;
    case 'echo_javelin':
    case 'resonance_storm': {
      m.tail(t, 1.6, 0.24);
      m.line(t, [0, -0.72], [0, 0.68], 0.126);
      m.v(t, 0, 0.64, 0.28, 0.48, 0.136);
      m.crystal(t, 0, 0.53, 0.29, 0.84);
      m.v(t, 0, -0.33, 0.21, 0.31, 0.11);
      if (name === 'resonance_storm') {
        m.v(0x46c8ff, 0, 0.16, 0.42, 0.54, 0.129);
        m.v(white, 0, -0.63, 0.24, 0.34, 0.11);
      }
      break;
    }
    case 'flux_echo': {
      m.disc(t, 0, 0, 0.6, 0.45, 0);
      m.arc(t, 0.38, 0.13, 0, 2.55);
      m.arc(0xffb5fb, 0.38, 0.13, Math.PI, 2.55);
      m.crystal(0xff80cb, 0, 0, 0.38, 0.51);
      spin = 4;
      break;
    }
    default:
      // Legacy/unknown ids stay visible. The two sky strikes are rendered
      // separately from their telegraphed field rather than as flying shots.
      m.crystal(t, 0, 0, 0.31, 0.91);
      break;
  }
  return { geometry: m.finish(name), spin };
}
