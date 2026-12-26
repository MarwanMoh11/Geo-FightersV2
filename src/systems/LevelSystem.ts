// --- LEVEL SYSTEM ---
// Builds THE PIT: a cyberpunk data-colosseum floating in a server void.
//
// Design language (the level IS one composed picture):
//   • RADIAL HIERARCHY — glowing reactor ring at center, clean dark
//     fight-floor mid-field, hot architectural rim. The eye always knows
//     where center is, and the dark floor keeps neon enemies readable.
//   • ARCHITECTURE, NOT BOXES — walls carry a pilaster rhythm + a continuous
//     emissive trim ring; gates are recessed portals with frames and
//     beacons; each corner vault has its own silhouette and accent color.
//   • A PLACE, NOT A VOID — a distant server-rack skyline and platform
//     under-glow surround the arena (medium+ tiers).
//
// Repeated scenery is merged. ArenaCollision uses LevelData footprints,
// independently of the detail in the scene meshes.

import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { makeCoreDeck, makeCoreBanks } from './dataCore';
import {
  LEVEL_DATA_CORE,
  LEVEL_THE_PIT,
  getCurrentLevel,
  PIT_GATES,
  type Obstacle,
  type LevelConfig,
} from '../core/LevelData';
import { dlog } from '../core/debug';
import { getQualityProfile } from '../core/quality';
import { onSettingsChange } from '../core/SettingsManager';
import { TRACK_HALF_WIDTH } from './eventSites';
import {
  caseTexture,
  entranceSpill,
  makeDeck,
  reactorSeal,
  roofTexture,
  trackTexture,
  wallTexture,
} from './arenaArt';

// Store references for cleanup
let groundMesh: THREE.Mesh | null = null;
const obstacleMeshes: THREE.Object3D[] = [];
const qualityListeners: Array<() => void> = [];
let doorwayLight: THREE.Texture | undefined;
let canopyMaterial: THREE.MeshLambertMaterial | undefined;

// --- PALETTE (one voice for the whole arena) ---
const C = {
  wall: 0x171b26,
  wallDark: 0x0e1119,
  metal: 0x232a3a,
  trim: 0x36e6ff, // arena ring light (matches UI primary)
  trimDim: 0x0d4a55,
  gateIdle: 0x0d4a55,
  gateHot: 0xff3d77,
  armory: 0xff8c3a,
  bank: 0xffcc33,
  substation: 0x9dff57,
  stash: 0xc46bff,
  depot: 0xffd75e,
  beaconRed: 0xff2244,
};

/**
 * Resolve a `public/` asset path against the build's base URL.
 *
 * vite.config.ts sets `base: './'` so the build runs from a nested path — a
 * portal's CDN, or the GitHub Pages project site under /Geo-FightersV2/.
 * Vite rewrites the URLs it owns (`assets/`, index.html), but a string
 * literal sitting in a data file is invisible to it, so a leading '/' here
 * addresses the ORIGIN root and 404s on every deploy that is not root-hosted.
 * That is the documented failure mode in docs/PUBLISHING_AND_MONETIZATION.md
 * §7; resolving at this one chokepoint means a path added to LevelData later
 * cannot quietly reintroduce it.
 */
function resolveAssetUrl(url: string): string {
  if (/^[a-z]+:/i.test(url) || url.startsWith('//')) return url;
  return import.meta.env.BASE_URL + url.replace(/^\/+/, '');
}

// CC0 texture cache (kept for generic/prop fallback + debug sandbox)
const textureCache = new Map<string, THREE.Texture>();
function loadTexture(url: string, repeatX = 1, repeatY = repeatX): THREE.Texture {
  const key = `${url}|${repeatX}|${repeatY}`;
  let tex = textureCache.get(key);
  if (!tex) {
    tex = new THREE.TextureLoader().load(resolveAssetUrl(url));
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    textureCache.set(key, tex);
  }
  return tex;
}

// Shared fallback materials (generic obstacles / debug sandbox)
let wallMaterial: THREE.MeshStandardMaterial | null = null;
let propMaterial: THREE.MeshStandardMaterial | null = null;

// Obstacles that get sculpted custom visuals instead of the generic box.
const CUSTOM_IDS = new Set([
  'wall_n',
  'wall_s',
  'wall_e',
  'wall_w',
  'armory',
  'databank',
  'substation',
  'stashden',
  'vending_1',
  'vending_2',
  'vending_3',
  'vending_4',
  'statue_base',
  'container_1',
  'container_2',
]);

/**
 * Initialize the level - creates ground plane and spawns all obstacles
 */
export function initLevel(scene: THREE.Scene): void {
  const level = getCurrentLevel();
  if (groundMesh) disposeLevel(scene);
  const core = level === LEVEL_DATA_CORE;
  const isPit = level === LEVEL_THE_PIT || core;
  C.trim = core ? 0xbd82ff : 0x36e6ff;
  C.trimDim = core ? 0x633981 : 0x0d4a55;
  C.gateIdle = C.trimDim;

  dlog(`[LEVEL] Initializing: ${level.name}`);
  dlog(`[LEVEL] Map size: ${level.mapWidth}x${level.mapHeight}`);
  dlog(`[LEVEL] Obstacles: ${level.obstacles.length}`);

  // Scene mood: background + fog melt the far skyline into the void
  scene.background = new THREE.Color(level.backgroundColor);
  scene.fog = new THREE.Fog(level.backgroundColor, 90, 260);

  createGround(scene, level, isPit);

  if (isPit) {
    const base = level.obstacles.find((o) => o.id === 'statue_base');
    if (base) {
      buildPitFloorDressing(scene, base);
      buildTheCore(scene, base);
    }
    buildPitWalls(scene, level);
    buildPitGates(scene);
    if (core) {
      const servers = makeCoreBanks(level);
      scene.add(servers);
      obstacleMeshes.push(servers);
    } else buildMaglevLane(scene, level);
    buildVaults(scene);
    buildDepotsAndContainers(scene);
    buildVoidSurround(scene, level);
  }

  // Only obstacles without a sculpted counterpart need generic visuals.
  for (const obstacle of level.obstacles) {
    if (!isPit || (!CUSTOM_IDS.has(obstacle.id) && !obstacle.id.startsWith('core_'))) {
      spawnObstacle(scene, obstacle);
    }
  }

  addArenaLighting(scene);

  dlog(`[LEVEL] Initialization complete`);
}

/**
 * Ground plane. THE PIT uses the procedural circuit-board surface; other
 * levels (debug sandbox) fall back to their declared file texture.
 */
function createGround(scene: THREE.Scene, level: LevelConfig, isPit: boolean): void {
  const low = getQualityProfile().tier === 'low';
  if (isPit) {
    groundMesh = level === LEVEL_DATA_CORE ? makeCoreDeck(level, low) : makeDeck(level, low);
  } else {
    const groundMaterial = new THREE.MeshStandardMaterial({
      roughness: 0.88,
      metalness: 0.22,
      color: level.groundTexture ? 0x565a68 : level.backgroundColor,
      map: level.groundTexture ? loadTexture(level.groundTexture, level.mapWidth / 40) : null,
    });
    groundMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(level.mapWidth, level.mapHeight),
      groundMaterial,
    );
  }
  groundMesh.name = level === LEVEL_DATA_CORE ? 'data-core-floor' : 'pit-floor';
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.receiveShadow = true;
  scene.add(groundMesh);
}

/** One translucent overlay, below blob shadows and interactive markers. */
function buildPitFloorDressing(scene: THREE.Scene, base: Obstacle): void {
  const seal = new THREE.Mesh(
    new THREE.PlaneGeometry(28, 28),
    new THREE.MeshBasicMaterial({
      map: reactorSeal(getQualityProfile().tier === 'low'),
      transparent: true,
      depthWrite: false,
    }),
  );
  seal.rotation.x = -Math.PI / 2;
  seal.position.set(base.x, 0.008, base.z);
  seal.renderOrder = -1;
  scene.add(seal);
  obstacleMeshes.push(seal);
}

/**
 * Arena walls: dark base slab + pilaster rhythm + one continuous emissive
 * trim ring at mid-height. Three merged meshes total.
 */
function buildPitWalls(scene: THREE.Scene, level: LevelConfig): void {
  const half = level.mapWidth / 2;
  const H = 10; // visual wall height
  const T = 6; // wall thickness
  const _m = new THREE.Matrix4();

  const baseParts: THREE.BufferGeometry[] = [];
  const pilasterParts: THREE.BufferGeometry[] = [];
  const trimParts: THREE.BufferGeometry[] = [];

  // The rail passes under each end wall. Keep the two lintels and both
  // jambs outside the playable surface, in the existing wall batches.
  const slab = (x: number, z: number, length: number, side: boolean, clearance = 0) => {
    const g = new THREE.BoxGeometry(length, H - clearance, T);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++)
      uv.setX(i, uv.getX(i) * Math.max(1, Math.round(length / 12)));
    if (side) g.rotateY(Math.PI / 2);
    baseParts.push(g.translate(x, (H + clearance) / 2, z));
  };
  const slot = TRACK_HALF_WIDTH + 0.55;
  const sideLength = level.mapHeight / 2 - slot;
  for (const sign of [-1, 1]) {
    const x = sign * (half + T / 2);
    slab(0, sign * (level.mapHeight / 2 + T / 2), level.mapWidth + T * 2, false);
    if (level === LEVEL_DATA_CORE) {
      slab(x, 0, level.mapHeight, true);
      continue;
    }
    slab(x, 0, 2 * slot, true, 3.15);
    for (const end of [-1, 1]) {
      const jamb = end * (slot + 0.36);
      slab(x, end * (slot + sideLength / 2), sideLength, true);
      pilasterParts.push(new THREE.BoxGeometry(T, 0.46, 0.76).translate(x, H + 0.23, jamb));
      trimParts.push(new THREE.BoxGeometry(T - 0.6, 0.08, 0.19).translate(x, H + 0.5, jamb));
      trimParts.push(new THREE.BoxGeometry(0.18, 3.1, 0.22).translate(sign * half, 1.55, jamb));
    }
  }

  // Pilasters every 10u along each inner face, skipping the gate openings
  const gateSpots = new Set([-35, 35]);
  for (let a = -60; a <= 60; a += 10) {
    if ([...gateSpots].some((g) => Math.abs(a - g) < 8)) continue;
    for (const side of [
      { x: a, z: -half + 0.5 }, // north inner face
      { x: a, z: half - 0.5 }, // south
      { x: half - 0.5, z: a }, // east
      { x: -half + 0.5, z: a }, // west
    ]) {
      if (side.z === 0) continue; // Keep the train tunnel clear.
      const g = new THREE.BoxGeometry(1.6, H + 0.8, 1.6);
      _m.makeTranslation(side.x, (H + 0.8) / 2, side.z);
      g.applyMatrix4(_m);
      pilasterParts.push(g);
    }
  }

  // Corner towers anchor the silhouette
  for (const cx of [-half - 1, half + 1]) {
    for (const cz of [-half - 1, half + 1]) {
      const g = new THREE.BoxGeometry(9, 17, 9);
      _m.makeTranslation(cx, 8.5, cz);
      g.applyMatrix4(_m);
      pilasterParts.push(g);
    }
  }

  // Continuous trim ring on the inner faces at y=7 (the arena "ring light")
  const trimY = 7;
  const trims = [
    { x: 0, z: -half + 0.15, w: level.mapWidth, d: 0.25 },
    { x: 0, z: half - 0.15, w: level.mapWidth, d: 0.25 },
    { x: half - 0.15, z: 0, w: 0.25, d: level.mapHeight },
    { x: -half + 0.15, z: 0, w: 0.25, d: level.mapHeight },
  ];
  for (const t of trims) {
    const g = new THREE.BoxGeometry(t.w, 0.35, t.d);
    _m.makeTranslation(t.x, trimY, t.z);
    g.applyMatrix4(_m);
    trimParts.push(g);
  }
  // Tower caps join the trim family
  for (const cx of [-half - 1, half + 1]) {
    for (const cz of [-half - 1, half + 1]) {
      const g = new THREE.BoxGeometry(9.4, 0.4, 9.4);
      _m.makeTranslation(cx, 17.1, cz);
      g.applyMatrix4(_m);
      trimParts.push(g);
    }
  }

  const base = new THREE.Mesh(
    BufferGeometryUtils.mergeGeometries(baseParts),
    new THREE.MeshLambertMaterial({ map: wallTexture() }),
  );
  base.receiveShadow = true;
  scene.add(base);
  obstacleMeshes.push(base);

  const pilasters = new THREE.Mesh(
    BufferGeometryUtils.mergeGeometries(pilasterParts),
    new THREE.MeshStandardMaterial({ color: C.metal, roughness: 0.5, metalness: 0.6 }),
  );
  pilasters.castShadow = false;
  scene.add(pilasters);
  obstacleMeshes.push(pilasters);

  const trim = new THREE.Mesh(
    BufferGeometryUtils.mergeGeometries(trimParts),
    new THREE.MeshBasicMaterial({ color: C.trim }),
  );
  scene.add(trim);
  obstacleMeshes.push(trim);

  // Red aircraft beacons on the four towers
  const beaconParts: THREE.BufferGeometry[] = [];
  for (const cx of [-half - 1, half + 1]) {
    for (const cz of [-half - 1, half + 1]) {
      const g = new THREE.SphereGeometry(0.55, 8, 6);
      _m.makeTranslation(cx, 18, cz);
      g.applyMatrix4(_m);
      beaconParts.push(g);
    }
  }
  const beacons = new THREE.Mesh(
    BufferGeometryUtils.mergeGeometries(beaconParts),
    new THREE.MeshBasicMaterial({ color: C.beaconRed }),
  );
  scene.add(beacons);
  obstacleMeshes.push(beacons);
}

// --- DATA-GATES ---
// Recessed portals with frames, lintels, hazard thresholds, and beacon
// lights. Panel materials are stored per-gate for the spawner telegraph.
const GATE_IDLE = new THREE.Color(C.gateIdle);
const GATE_HOT = new THREE.Color(C.gateHot);
const gateMats: THREE.MeshBasicMaterial[] = [];
const gateHeat: number[] = [];
let gatesSealed = false;

function buildPitGates(scene: THREE.Scene): void {
  gateMats.length = 0;
  gateHeat.length = 0;
  const _m = new THREE.Matrix4();
  const frameParts: THREE.BufferGeometry[] = [];
  const hazardParts: THREE.BufferGeometry[] = [];

  for (const gate of PIT_GATES) {
    const alongX = gate.nz !== 0;
    const panelW = gate.width;
    const panelH = 6.4;

    // Glow panel, slightly recessed into the wall face
    const panelMat = new THREE.MeshBasicMaterial({
      color: C.gateIdle,
      transparent: true,
      opacity: 0.9,
    });
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(panelW - 2.2, panelH), panelMat);
    panel.position.set(gate.x + gate.nx * 0.35, panelH / 2, gate.z + gate.nz * 0.35);
    panel.rotation.y = Math.atan2(gate.nx, gate.nz);
    scene.add(panel);
    obstacleMeshes.push(panel);
    gateMats.push(panelMat);
    gateHeat.push(0);

    // Frame: two posts + lintel, protruding from the wall face
    for (const side of [-1, 1]) {
      const post = new THREE.BoxGeometry(1.3, 9.4, 1.3);
      const px = gate.x + (alongX ? side * (panelW / 2) : gate.nx * 0.5);
      const pz = gate.z + (alongX ? gate.nz * 0.5 : side * (panelW / 2));
      _m.makeTranslation(px, 4.7, pz);
      post.applyMatrix4(_m);
      frameParts.push(post);
    }
    const lintel = new THREE.BoxGeometry(
      alongX ? panelW + 2.6 : 1.5,
      1.5,
      alongX ? 1.5 : panelW + 2.6,
    );
    _m.makeTranslation(gate.x + gate.nx * 0.5, 8.2, gate.z + gate.nz * 0.5);
    lintel.applyMatrix4(_m);
    frameParts.push(lintel);

    // Hazard threshold: amber warning strip on the floor at the opening
    const strip = new THREE.PlaneGeometry(alongX ? panelW : 2.6, alongX ? 2.6 : panelW);
    _m.makeRotationX(-Math.PI / 2);
    strip.applyMatrix4(_m);
    _m.makeTranslation(gate.x + gate.nx * 2.2, 0.03, gate.z + gate.nz * 2.2);
    strip.applyMatrix4(_m);
    hazardParts.push(strip);
  }

  const frames = new THREE.Mesh(
    BufferGeometryUtils.mergeGeometries(frameParts),
    new THREE.MeshStandardMaterial({ color: C.metal, roughness: 0.45, metalness: 0.7 }),
  );
  frames.castShadow = false;
  scene.add(frames);
  obstacleMeshes.push(frames);

  const hazards = new THREE.Mesh(
    BufferGeometryUtils.mergeGeometries(hazardParts),
    new THREE.MeshBasicMaterial({
      color: 0xffaa00,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    }),
  );
  hazards.renderOrder = 3;
  scene.add(hazards);
  obstacleMeshes.push(hazards);
}

/** Flare a gate's panel (index into PIT_GATES). Called by the spawner. */
export function pulseGate(index: number): void {
  if (index >= 0 && index < gateHeat.length) gateHeat[index] = 1;
}

/** Boss arena: gates seal (hold hot) while true. */
export function setGatesSealed(sealed: boolean): void {
  gatesSealed = sealed;
}

/** Per-frame gate glow decay. Called from the main loop. */
export function updateGateFx(dt: number): void {
  for (let i = 0; i < gateMats.length; i++) {
    if (gatesSealed) {
      gateMats[i].color.copy(GATE_HOT);
      continue;
    }
    if (gateHeat[i] <= 0) continue;
    gateHeat[i] = Math.max(0, gateHeat[i] - dt * 1.6);
    gateMats[i].color.copy(GATE_IDLE).lerp(GATE_HOT, gateHeat[i]);
  }
}

// --- MAGLEV LANE ---
// The train travels towards +X. Reuse the impact test's exact half-width
// so the warning, the idle lane and the actual danger zone always agree.
let rail:
  | {
      material: THREE.MeshLambertMaterial;
      idle: THREE.Texture;
      warning: THREE.Texture;
    }
  | undefined;

function buildMaglevLane(scene: THREE.Scene, level: LevelConfig): void {
  const idle = trackTexture(level.mapWidth, false);
  const warning = trackTexture(level.mapWidth, true);
  const material = new THREE.MeshLambertMaterial({ map: idle, depthWrite: false });
  rail = { idle, warning, material };
  const bed = new THREE.Mesh(
    new THREE.PlaneGeometry(level.mapWidth, TRACK_HALF_WIDTH * 2),
    material,
  );
  bed.rotation.x = -Math.PI / 2;
  bed.position.y = 0.008;
  bed.receiveShadow = true;
  bed.renderOrder = 1;
  scene.add(bed);
  obstacleMeshes.push(bed);
}

export function setRailGlow(on: boolean): void {
  if (rail) rail.material.map = on ? rail.warning : rail.idle;
}

// --- THE CORE ---
// The square foundation follows the collision footprint. An eight-sided
// inducer and its luminous windings support the suspended, faceted heart.
// All fixed industrial parts are grouped into two material batches.
function buildTheCore(scene: THREE.Scene, base: Obstacle): void {
  const core = new THREE.Group();
  core.position.set(base.x, 0, base.z);
  core.scale.set(base.width / 10, 1, base.depth / 10);
  const metal: THREE.BufferGeometry[] = [];
  const light: THREE.BufferGeometry[] = [];
  function part(batch: THREE.BufferGeometry[], shape: THREE.BufferGeometry, tint: number) {
    const count = shape.attributes.position.count;
    const color = new THREE.Color(tint);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
    shape.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    batch.push(shape);
  }
  const box = (x: number, y: number, z: number, w: number, h: number, d: number) =>
    new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const disk = (y: number, r: number, b: number, h: number) =>
    new THREE.CylinderGeometry(r, b, h, 8).rotateY(Math.PI / 8).translate(0, y, 0);
  part(metal, box(0, 0.36, 0, 10, 0.72, 10), 0x0d1a31);
  part(light, box(0, 0.76, 0, 9.96, 0.08, 9.96), 0x137490);
  part(metal, box(0, 0.94, 0, 9.66, 0.29, 9.66), 0x1b3657);
  part(metal, disk(1.28, 4.48, 4.9, 0.42), 0x405674);
  part(metal, disk(1.55, 4.12, 4.12, 0.19), 0x091a30);
  part(light, disk(1.68, 3.78, 3.78, 0.09), 0x0a6487);
  part(metal, disk(1.85, 3.28, 3.58, 0.32), 0x162b48);
  part(metal, disk(2.86, 1.75, 2.5, 1.9), 0x284768);
  part(light, disk(3.93, 1.69, 1.69, 0.26), 0x3be9ff);
  part(metal, disk(4.19, 2.2, 1.77, 0.26), 0x42678d);
  part(light, disk(4.35, 1.87, 1.87, 0.08), 0x118fbe);
  part(light, disk(4.42, 1.3, 1.3, 0.08), 0xa5faff);
  for (let i = 0; i < 8; i++) {
    const angle = (Math.PI * i) / 4;
    part(metal, box(0, 1.95, 3.04, 0.86, 0.45, 1.6).rotateY(angle), 0x2d4766);
    part(light, box(0, 2.19, 3.16, 0.24, 0.04, 0.98).rotateY(angle), 0x34bcd9);
    if (i % 2) continue;
    // Raised corner clamps protect the rings without protruding past 5u.
    part(metal, box(4.02, 1.5, 4.02, 1.3, 1.12, 1.3).rotateY(angle), 0x395370);
    part(metal, box(4.02, 2.1, 4.02, 0.98, 0.14, 0.98).rotateY(angle), 0x0c1c36);
    part(light, box(4.02, 2.19, 4.02, 0.73, 0.07, 0.19).rotateY(angle), 0x4cdff9);
  }
  for (const [tilt, turn, r] of [
    [0.62, 0.6, 3.19],
    [-0.64, 0.25, 2.72],
  ]) {
    const loop = new THREE.TorusGeometry(r, 0.067, 5, 48);
    loop
      .rotateX(Math.PI / 2 + tilt)
      .rotateY(turn)
      .translate(0, 6.9, 0);
    part(light, loop, r > 3 ? 0x2495df : 0x54e6ff);
  }
  for (const [pieces, material] of [
    [
      metal,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0.48 }),
    ],
    [light, new THREE.MeshBasicMaterial({ vertexColors: true })],
  ] as const) {
    const geometry = BufferGeometryUtils.mergeGeometries(pieces);
    for (const piece of pieces) piece.dispose();
    core.add(new THREE.Mesh(geometry, material));
  }

  const gem = new THREE.OctahedronGeometry(1.86);
  gem.scale(1, 1.36, 1).rotateX(0.32).rotateZ(-0.24);
  const colors = new Float32Array(gem.attributes.position.count * 3);
  const facets = [0x3edaff, 0x0877b5, 0x16a9fa, 0x76ebff, 0xc9ffff, 0x3dc3ff, 0x047eb7, 0x1772d4];
  for (let i = 0; i < gem.attributes.position.count; i++)
    new THREE.Color(facets[Math.floor(i / 3)]).toArray(colors, i * 3);
  gem.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const heart = new THREE.Mesh(gem, new THREE.MeshBasicMaterial({ vertexColors: true }));
  heart.position.y = 6.94;
  core.add(heart);
  const cage = new THREE.Mesh(
    gem.clone(),
    new THREE.MeshBasicMaterial({ color: 0x7feeff, wireframe: true }),
  );
  cage.scale.setScalar(1.2);
  cage.position.copy(heart.position);
  core.add(cage);
  scene.add(core);
  obstacleMeshes.push(core);
}

// --- INTERACTION GRAMMAR ---
// Every enterable structure speaks one visual language so "you can USE
// this" reads from across the arena: a recessed doorway that frames
// BreachSystem's glowing door quad, an accent lamp above the opening,
// shallow entry steps, and a light-spill apron on the floor in front.
// Buildings are authored in LOCAL space with the door on the +z face, then
// the whole group is rotated to face its real approach direction — so the
// grammar always lands exactly on the node's trigger point.

function bodyMat(color: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.45 });
}

function metalMat(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: C.metal, roughness: 0.4, metalness: 0.7 });
}

/**
 * The doorway kit: recess + frame + lamp + steps + floor apron, on the
 * local +z face at distance `face` from the group origin.
 */
function addDoorway(
  g: THREE.Group,
  face: number,
  doorW: number,
  doorH: number,
  accent: number,
): void {
  // Recess: a dark inset so the additive breach door glows out of a void
  const recess = new THREE.Mesh(
    new THREE.PlaneGeometry(doorW, doorH),
    new THREE.MeshBasicMaterial({ color: 0x04060b }),
  );
  recess.position.set(0, doorH / 2, face + 0.03);
  g.add(recess);

  // Frame posts + lintel around the opening
  const fm = metalMat();
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.7, doorH + 0.8, 0.8), fm);
    post.position.set(side * (doorW / 2 + 0.45), (doorH + 0.8) / 2, face + 0.3);
    post.castShadow = false;
    g.add(post);
  }
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(doorW + 1.9, 0.7, 1.0), fm);
  lintel.position.set(0, doorH + 0.85, face + 0.3);
  lintel.castShadow = false;
  g.add(lintel);

  // Accent lamp above the door — the "OPEN" sign
  const lamp = new THREE.Mesh(
    new THREE.BoxGeometry(doorW * 0.85, 0.3, 0.32),
    new THREE.MeshBasicMaterial({ color: accent }),
  );
  lamp.position.set(0, doorH + 0.42, face + 0.55);
  g.add(lamp);

  // Entry steps down to arena level
  const sm = new THREE.MeshStandardMaterial({ color: C.wallDark, roughness: 0.6, metalness: 0.4 });
  const stepSpecs = [
    { h: 0.34, out: 0.9 },
    { h: 0.17, out: 1.9 },
  ];
  for (const s of stepSpecs) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(doorW + 1.8, s.h, 1.1), sm);
    step.position.set(0, s.h / 2, face + s.out);
    step.receiveShadow = true;
    g.add(step);
  }

  // Light spill on the floor — the standing spot glows in the node's color
  const apron = new THREE.Mesh(
    new THREE.PlaneGeometry(doorW + 3.2, 4.8),
    new THREE.MeshBasicMaterial({
      color: accent,
      map: (doorwayLight ??= entranceSpill()),
      transparent: true,
      opacity: 0.25,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  apron.rotation.x = -Math.PI / 2;
  apron.position.set(0, 0.045, face + 2.7);
  apron.renderOrder = 3;
  g.add(apron);
}

function roofMaterial(accent: number) {
  return new THREE.MeshLambertMaterial({ map: roofTexture(accent) });
}

// --- CORNER VAULTS ---
// Rebuilt around their entrances. Solid decoration stays inside each
// collider footprint; only flat steps/aprons spill onto walkable floor.
function buildVaults(scene: THREE.Scene): void {
  // ARMORY (-52,-52 · faces +z): military checkpoint — twin turret pods
  // flank the recessed blast door; ammo cases stacked against the facade.
  {
    const g = new THREE.Group();
    g.position.set(-52, 0, -52);

    const body = new THREE.Mesh(new THREE.BoxGeometry(16, 8, 14), bodyMat(C.wall));
    body.position.y = 4;
    body.castShadow = false;
    body.receiveShadow = true;
    g.add(body);
    const upper = new THREE.Mesh(new THREE.BoxGeometry(12, 3, 10), bodyMat(C.wallDark));
    upper.position.set(0, 9.5, -1);
    upper.castShadow = false;
    g.add(upper);

    // Twin turret pods watching the approach
    for (const side of [-1, 1]) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.7, 2.6, 10), metalMat());
      pod.position.set(side * 5.4, 9.2, 4.2);
      pod.castShadow = false;
      g.add(pod);
      const gun = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 2.6), metalMat());
      gun.position.set(side * 5.4, 9.4, 6);
      g.add(gun);
      const eye = new THREE.Mesh(
        new THREE.SphereGeometry(0.34, 8, 6),
        new THREE.MeshBasicMaterial({ color: C.armory }),
      );
      eye.position.set(side * 5.4, 9.4, 7.2);
      g.add(eye);
    }

    // Ammo cases by the door (inside the footprint)
    for (const [cx, cy] of [
      [-5.6, 0.65],
      [-5.6, 1.95],
      [5.9, 0.65],
    ]) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.3, 1.7), bodyMat(0x3a4152));
      box.position.set(cx, cy, 6);
      box.castShadow = false;
      g.add(box);
    }

    // Accent cornice
    const strip = new THREE.Mesh(new THREE.BoxGeometry(16.3, 0.34, 14.3), roofMaterial(C.armory));
    strip.position.y = 8.2;
    g.add(strip);

    addDoorway(g, 7, 3.8, 4.2, C.armory);
    scene.add(g);
    obstacleMeshes.push(g);
  }

  // DATA BANK (52,-52 · faces +z): grand vault — portico columns frame the
  // entrance, a huge round vault-door dish sits in the recess wall.
  {
    const g = new THREE.Group();
    g.position.set(52, 0, -52);

    const body = new THREE.Mesh(new THREE.BoxGeometry(16, 9, 12), bodyMat(C.wall));
    body.position.y = 4.5;
    body.castShadow = false;
    body.receiveShadow = true;
    g.add(body);

    // Portico: columns either side of the door only — the entrance is the
    // composition's center, not decoration
    for (const cx of [-5.9, -3.1, 3.1, 5.9]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(1.4, 9.8, 1.4), metalMat());
      col.position.set(cx, 4.9, 6.2);
      col.castShadow = false;
      g.add(col);
    }
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(17.4, 1.2, 14), bodyMat(C.wallDark));
    cornice.position.y = 9.9;
    cornice.castShadow = false;
    g.add(cornice);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(17.6, 0.36, 14.2), roofMaterial(C.bank));
    strip.position.y = 10.6;
    g.add(strip);

    // The vault dish: a big gold-ringed disk above the doorway
    const dish = new THREE.Mesh(
      new THREE.TorusGeometry(1.9, 0.3, 8, 28),
      new THREE.MeshBasicMaterial({ color: C.bank }),
    );
    dish.position.set(0, 6.8, 6.05);
    g.add(dish);

    addDoorway(g, 6, 3.4, 4.2, C.bank);
    scene.add(g);
    obstacleMeshes.push(g);
  }

  // SUBSTATION (-52,52 · faces -z after rotation): live transformer yard —
  // coil stacks arc green, vent grills glow, hazard chevrons at the door.
  {
    const g = new THREE.Group();
    g.position.set(-52, 0, 52);
    g.rotation.y = Math.PI; // authored +z door → real -z approach

    const body = new THREE.Mesh(new THREE.BoxGeometry(14, 5.5, 14), bodyMat(C.wall));
    body.position.y = 2.75;
    body.castShadow = false;
    body.receiveShadow = true;
    g.add(body);

    for (const cx of [-3.6, 3.6]) {
      const coil = new THREE.Mesh(new THREE.CylinderGeometry(2, 2.3, 4.6, 10), metalMat());
      coil.position.set(cx, 7.7, -2);
      coil.castShadow = false;
      g.add(coil);
      for (let ring = 0; ring < 3; ring++) {
        const disc = new THREE.Mesh(
          new THREE.CylinderGeometry(2.35, 2.35, 0.22, 10),
          new THREE.MeshBasicMaterial({ color: C.substation, transparent: true, opacity: 0.55 }),
        );
        disc.position.set(cx, 6.4 + ring * 1.5, -2);
        g.add(disc);
      }
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.9, 0.9, 1, 8),
        new THREE.MeshBasicMaterial({ color: C.substation }),
      );
      cap.position.set(cx, 10.4, -2);
      g.add(cap);
    }

    // Glowing vent grills flanking the door
    for (const side of [-1, 1]) {
      const vent = new THREE.Mesh(
        new THREE.PlaneGeometry(2.6, 1.5),
        new THREE.MeshBasicMaterial({ color: C.substation, transparent: true, opacity: 0.4 }),
      );
      vent.position.set(side * 4.6, 2.4, 7.04);
      g.add(vent);
    }

    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(14.3, 0.34, 14.3),
      roofMaterial(C.substation),
    );
    strip.position.y = 5.7;
    g.add(strip);

    addDoorway(g, 7, 3.4, 3.6, C.substation);
    scene.add(g);
    obstacleMeshes.push(g);
  }

  // STASH DEN (52,52 · faces -x after rotation): smuggler front — shutter
  // slats over the recess, tilted awning, crooked neon sign, crate clutter.
  {
    const g = new THREE.Group();
    g.position.set(52, 0, 52);
    g.rotation.y = -Math.PI / 2; // authored +z door → real -x approach

    const body = new THREE.Mesh(new THREE.BoxGeometry(13, 6, 13), bodyMat(C.wall));
    body.position.y = 3;
    body.castShadow = false;
    body.receiveShadow = true;
    g.add(body);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(13, 0.24, 13), roofMaterial(C.stash));
    roof.position.y = 6.12;
    g.add(roof);
    addDoorway(g, 6.5, 3.4, 3.8, C.stash);

    // Half-raised shutter slats hanging in the doorway
    for (let i = 0; i < 3; i++) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.34, 0.2), metalMat());
      slat.position.set(0, 3.5 - i * 0.42, 6.58);
      g.add(slat);
    }

    // Tilted awning over the entrance
    const awning = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.28, 2.6), bodyMat(0x33203f));
    awning.position.set(0, 5.1, 7);
    awning.rotation.x = 0.3;
    awning.castShadow = false;
    g.add(awning);

    // Crooked neon sign beside the door
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(1.1, 2.8),
      new THREE.MeshBasicMaterial({ color: C.stash, transparent: true, opacity: 0.75 }),
    );
    sign.position.set(4.1, 3.4, 6.56);
    sign.rotation.z = -0.06;
    g.add(sign);

    // Crate clutter against the facade
    for (const [cx, cy, s] of [
      [-4.8, 0.8, 1.6],
      [-4.5, 2.2, 1.2],
      [4.9, 0.7, 1.4],
    ]) {
      const crate = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), bodyMat(0x3d4356));
      crate.position.set(cx, cy, 5.6);
      crate.castShadow = false;
      g.add(crate);
    }

    scene.add(g);
    obstacleMeshes.push(g);
  }
}

// --- SUPPLY DEPOT KIOSKS ---
// Vending machines became service kiosks: cantilevered canopy over the
// interaction spot, big menu screen, side light strips, lit floor pad —
// the "stand here" square is architectural, not implied.
function buildDepotKiosk(scene: THREE.Scene, x: number, z: number, rotY: number): void {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = rotY;

  // Machine body (authored 10 wide × 4 deep, door on +z)
  const body = new THREE.Mesh(new THREE.BoxGeometry(10, 5.2, 4), bodyMat(0x1c2330));
  body.position.y = 2.6;
  body.castShadow = false;
  body.receiveShadow = true;
  g.add(body);

  // Menu screen spanning the front
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(7.6, 2.4),
    new THREE.MeshBasicMaterial({ color: C.depot, transparent: true, opacity: 0.8 }),
  );
  screen.position.set(0, 3.1, 2.04);
  g.add(screen);
  // Item shelf glow line under the screen
  const shelf = new THREE.Mesh(
    new THREE.BoxGeometry(7.6, 0.22, 0.2),
    new THREE.MeshBasicMaterial({ color: 0xfff2c0 }),
  );
  shelf.position.set(0, 1.6, 2.06);
  g.add(shelf);

  // Side light strips
  for (const side of [-1, 1]) {
    const stripLight = new THREE.Mesh(
      new THREE.BoxGeometry(0.3, 4.6, 0.3),
      new THREE.MeshBasicMaterial({ color: C.depot }),
    );
    stripLight.position.set(side * 4.9, 2.5, 1.9);
    g.add(stripLight);
  }

  // Cantilevered canopy over the standing spot (no ground posts — braces
  // hang from the machine top, so nothing solid sits in walkable space)
  const canopy = new THREE.Mesh(
    new THREE.BoxGeometry(11, 0.34, 6.4),
    (canopyMaterial ??= roofMaterial(C.depot)),
  );
  canopy.position.set(0, 5.6, 1.6);
  canopy.castShadow = false;
  g.add(canopy);
  const canopyEdge = new THREE.Mesh(
    new THREE.BoxGeometry(11.1, 0.2, 0.3),
    new THREE.MeshBasicMaterial({ color: C.depot }),
  );
  canopyEdge.position.set(0, 5.6, 4.75);
  g.add(canopyEdge);
  for (const side of [-1, 1]) {
    const brace = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.35, 3.6), metalMat());
    brace.position.set(side * 4.6, 5.15, 3.1);
    brace.rotation.x = -0.35;
    g.add(brace);
  }

  // Lit floor pad under the canopy — the interaction square
  const pad = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 4),
    new THREE.MeshBasicMaterial({
      color: C.depot,
      map: (doorwayLight ??= entranceSpill()),
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  pad.rotation.x = -Math.PI / 2;
  pad.position.set(0, 0.045, 3.4);
  pad.renderOrder = 3;
  g.add(pad);

  scene.add(g);
  obstacleMeshes.push(g);
}

// --- DEPOTS + CONTAINERS ---
function buildDepotsAndContainers(scene: THREE.Scene): void {
  const level = getCurrentLevel();

  // Kiosks: authored facing +z, rotated to their approach direction
  // (must mirror BreachSystem's depot door directions)
  buildDepotKiosk(scene, 0, -60, 0); // north wall, faces +z (south)
  buildDepotKiosk(scene, 0, 60, Math.PI); // south wall, faces -z
  buildDepotKiosk(scene, 60, 20, -Math.PI / 2); // east wall, faces -x
  buildDepotKiosk(scene, -60, -20, Math.PI / 2); // west wall, faces +x

  if (level === LEVEL_DATA_CORE) return;
  const hatch = new THREE.MeshLambertMaterial({ map: caseTexture() });
  for (const obs of level.obstacles) {
    if (obs.id.startsWith('container_')) {
      const g = new THREE.Group();
      g.position.set(obs.x, 0, obs.z);
      const body = new THREE.Mesh(new THREE.BoxGeometry(obs.width, 3.2, obs.depth), hatch);
      body.position.y = 1.6;
      body.castShadow = false;
      body.receiveShadow = true;
      g.add(body);
      const stripe = new THREE.Mesh(
        new THREE.BoxGeometry(obs.width + 0.1, 0.5, obs.depth + 0.1),
        new THREE.MeshBasicMaterial({ color: C.trimDim }),
      );
      stripe.position.y = 2.4;
      g.add(stripe);
      scene.add(g);
      obstacleMeshes.push(g);
    }
  }
}

// --- VOID SURROUND ---
// The arena floats on a platform in a datacenter void: apron slab with
// under-glow rim + a distant server-rack skyline (medium+ tiers).
function buildVoidSurround(scene: THREE.Scene, level: LevelConfig): void {
  // Platform apron the arena sits on
  const apron = new THREE.Mesh(
    new THREE.BoxGeometry(level.mapWidth + 34, 3, level.mapHeight + 34),
    new THREE.MeshStandardMaterial({ color: 0x0a0d15, roughness: 0.85, metalness: 0.25 }),
  );
  apron.position.y = -1.6;
  scene.add(apron);
  obstacleMeshes.push(apron);

  // Under-glow rim: soft cyan halo beneath the platform edge
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(level.mapWidth + 90, level.mapHeight + 90),
    new THREE.MeshBasicMaterial({
      color: C.trimDim,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = -3.4;
  scene.add(glow);
  obstacleMeshes.push(glow);

  // Distant server-rack skyline: a broken ring of monoliths with a few
  // emissive status strips. One merged mesh + one strip mesh. Deterministic
  // pseudo-random layout (no Math.random → same city every run).
  const rackParts: THREE.BufferGeometry[] = [];
  const stripParts: THREE.BufferGeometry[] = [];
  const _m = new THREE.Matrix4();
  const R0 = level.mapWidth * 1.35;
  const N = 34;
  for (let i = 0; i < N; i++) {
    const seed = Math.sin(i * 127.1) * 43758.5453;
    const f = seed - Math.floor(seed); // 0..1
    const angle = (i / N) * Math.PI * 2 + f * 0.12;
    const radius = R0 + f * 70;
    const w = 14 + f * 22;
    const h = 26 + ((f * 7919) % 1) * 58;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;

    const g = new THREE.BoxGeometry(w, h, w);
    _m.makeRotationY(angle);
    g.applyMatrix4(_m);
    _m.makeTranslation(x, h / 2 - 6, z);
    g.applyMatrix4(_m);
    rackParts.push(g);

    if (i % 3 === 0) {
      const s = new THREE.BoxGeometry(0.8, h * 0.55, 0.8);
      _m.makeTranslation(
        x - Math.cos(angle) * (w / 2 + 0.6),
        h * 0.4,
        z - Math.sin(angle) * (w / 2 + 0.6),
      );
      s.applyMatrix4(_m);
      stripParts.push(s);
    }
  }
  const racks = new THREE.Mesh(
    BufferGeometryUtils.mergeGeometries(rackParts),
    new THREE.MeshStandardMaterial({ color: 0x0d1019, roughness: 0.9, metalness: 0.3 }),
  );
  scene.add(racks);
  obstacleMeshes.push(racks);
  const strips = new THREE.Mesh(
    BufferGeometryUtils.mergeGeometries(stripParts),
    new THREE.MeshBasicMaterial({ color: C.trimDim }),
  );
  scene.add(strips);
  obstacleMeshes.push(strips);

  // Skyline is atmosphere, not gameplay — cull it on the Low tier
  const applySkylineQuality = () => {
    const on = getQualityProfile().neonLights;
    racks.visible = on;
    strips.visible = on;
    glow.visible = on;
  };
  applySkylineQuality();
  qualityListeners.push(onSettingsChange(applySkylineQuality));
}

/**
 * Generic obstacle fallback (debug sandbox / any non-sculpted obstacle).
 */
function spawnObstacle(scene: THREE.Scene, obstacle: Obstacle): void {
  const height = obstacle.height ?? (obstacle.type === 'wall' ? 6 : 3);
  const geometry = new THREE.BoxGeometry(obstacle.width, height, obstacle.depth);

  let material: THREE.MeshStandardMaterial;
  if (obstacle.type === 'wall') {
    if (!wallMaterial) {
      wallMaterial = new THREE.MeshStandardMaterial({
        color: 0x3a3a45,
        roughness: 0.6,
        metalness: 0.2,
      });
    }
    material = wallMaterial;
  } else {
    if (!propMaterial) {
      propMaterial = new THREE.MeshStandardMaterial({
        color: 0x555566,
        roughness: 0.5,
        metalness: 0.4,
      });
    }
    material = propMaterial;
  }

  const meshMaterial = material.clone();
  if (obstacle.asset) {
    meshMaterial.map = loadTexture(obstacle.asset, 1);
    meshMaterial.color.setHex(0xbbbbbb);
  }

  const group = new THREE.Group();
  group.position.set(obstacle.x, 0, obstacle.z);
  const mainMesh = new THREE.Mesh(geometry, meshMaterial);
  mainMesh.position.y = height / 2;
  mainMesh.castShadow = false;
  mainMesh.receiveShadow = true;
  mainMesh.name = obstacle.id;
  group.add(mainMesh);
  scene.add(group);
  obstacleMeshes.push(group);
}

/**
 * Arena lighting: THE CORE radiates cool light from center; the four vault
 * corners each glow their accent color. Point lights are expensive on old
 * GPUs, so the whole set rides the existing quality toggle.
 */
const arenaLights: THREE.PointLight[] = [];

function addArenaLighting(scene: THREE.Scene): void {
  const coreLight = new THREE.PointLight(0x36e6ff, 1.1, 90);
  coreLight.position.set(0, 14, -20);

  const corners = [
    new THREE.PointLight(C.armory, 0.55, 65),
    new THREE.PointLight(C.bank, 0.55, 65),
    new THREE.PointLight(C.substation, 0.5, 65),
    new THREE.PointLight(C.stash, 0.5, 65),
  ];
  corners[0].position.set(-52, 14, -52);
  corners[1].position.set(52, 14, -52);
  corners[2].position.set(-52, 12, 52);
  corners[3].position.set(52, 12, 52);

  arenaLights.length = 0;
  arenaLights.push(coreLight, ...corners);

  const applyLightQuality = () => {
    const enabled = getQualityProfile().neonLights;
    for (const light of arenaLights) light.visible = enabled;
  };

  for (const light of arenaLights) scene.add(light);
  applyLightQuality();
  qualityListeners.push(onSettingsChange(applyLightQuality));
}

/**
 * Clean up level resources
 */
export function disposeLevel(scene: THREE.Scene): void {
  for (const unsubscribe of qualityListeners) unsubscribe();
  qualityListeners.length = 0;
  for (const light of arenaLights) scene.remove(light);
  gateMats.length = gateHeat.length = 0;
  gatesSealed = false;
  doorwayLight = canopyMaterial = undefined;
  arenaLights.length = 0;
  if (rail) {
    rail.idle.dispose();
    rail.warning.dispose();
    rail.material.map = null;
    rail = undefined;
  }
  if (groundMesh) {
    scene.remove(groundMesh);
    groundMesh.geometry.dispose();
    if (groundMesh.material instanceof THREE.MeshLambertMaterial)
      groundMesh.material.map?.dispose();
    if (groundMesh.material instanceof THREE.Material) {
      groundMesh.material.dispose();
    }
    groundMesh = null;
  }

  // Some kiosk and container materials share a canvas. Release each map
  // once, without invalidating the generic asset cache for the next load.
  const materials = new Set<THREE.Material>();
  const maps = new Set<THREE.CanvasTexture>();
  for (const obj of obstacleMeshes) {
    scene.remove(obj);
    obj.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.dispose();
      if (Array.isArray(child.material)) child.material.forEach((m) => materials.add(m));
      else materials.add(child.material);
    });
  }
  for (const material of materials) {
    if ('map' in material && material.map instanceof THREE.CanvasTexture) maps.add(material.map);
    material.dispose();
  }
  for (const map of maps) map.dispose();
  obstacleMeshes.length = 0;

  if (wallMaterial) {
    wallMaterial.dispose();
    wallMaterial = null;
  }
  if (propMaterial) {
    propMaterial.dispose();
    propMaterial = null;
  }
}
