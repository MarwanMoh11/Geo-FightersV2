/** The host simulates the finale. Both peers display the same warnings from
 * the match clock. Survive the last two minutes or destroy the boss to win. */

import * as THREE from 'three';
import { world, type Entity } from '../core/world';
import { spawnEnemy, spawnEnemyProjectile } from '../core/factories';
import { EnemyType } from '../core/enemyTypes';
import { getGameTime, LEVEL_DURATION, BOSS_SPAWN_TIME } from './ChestSystem';
import { triggerVictory } from './GameManager';
import { playExplosion } from '../core/audio';
import { dlog } from '../core/debug';
import { hitPlayer, awardCredits } from './CombatPlayers';
import { finaleEntrance, reinforcementRoom } from './TimelineSpawner';
import { BOSS_CLEARANCE, pursuitMap } from './pursuit';

// --- BOSS STATE ---
let bossSpawned = false;
let bossEntity: Entity | null = null;

const BOSS_SIZE = 9;
const activePilots: Entity[] = [];
const arenaCenter = new THREE.Vector3();
const BARRAGE_INTERVAL = 6;
const CHARGE_DURATION = 1.2;
const BOLT_COUNT = 12;
const BOLT_SPEED = 12;
const BOLT_OFFSET = 1.5;
const WAVE_INTERVAL = 10;
const WAVE_RADIUS = 12;
const WAVE_WARNING = 1;
const WAVE_LIFETIME = 2.5;

type BossVisuals = {
  time: number;
  lead: number;
  container: THREE.Group;
  ring1: THREE.Mesh;
  ring2: THREE.Mesh;
  ring3: THREE.Mesh;
  warnings: THREE.Group;
  paths: THREE.LineSegments<THREE.BufferGeometry, THREE.LineDashedMaterial>;
  wave: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
};
const visuals = new WeakMap<THREE.Object3D, BossVisuals>();

// Boss is now killable. This is the boss HP pool — tune freely. The run is also
// still winnable by simply surviving until the boss escapes at LEVEL_DURATION.
const BOSS_MAX_HEALTH = 20000;

// --- RESET ---
/**
 * Reset the boss spawn state for a fresh run.
 */
export function resetBoss() {
  bossSpawned = false;
  bossEntity = null;
  activePilots.length = 0;
}

/** Keep the same boss and attack timers across a host handoff. */
export function adoptBoss() {
  bossEntity = world.with('isBoss').first ?? null;
  bossSpawned = !!bossEntity;
}

/** Keep the existing model for the next snapshot and release the simulation. */
export function relinquishBoss() {
  resetBoss();
}

function drawBoss(e: Entity, fx: BossVisuals) {
  const time = fx.time + fx.lead;
  const phase = time - BOSS_SPAWN_TIME;
  const yaw = e.rotationY ?? 0;
  if (e.transform) e.transform.rotation.y = yaw;
  fx.ring1.rotation.set(phase * 0.8, phase * 0.5, 0);
  fx.ring2.rotation.set(0, -phase * 0.6, phase * 0.4);
  fx.ring3.rotation.set(-phase * 0.7, 0, -phase * 0.3);
  // Barrage projectiles use world axes even while the enemy turns.
  fx.warnings.rotation.y = -yaw;
  const charge = e.chargeTimer ?? 0;
  fx.paths.visible = charge > 0;
  if (charge > 0) {
    const progress = THREE.MathUtils.clamp(1 - (charge - fx.lead) / CHARGE_DURATION, 0, 1);
    fx.paths.material.opacity = 0.22 + 0.66 * progress;
    fx.container.scale.setScalar(1.03 + progress * 0.13);
  } else {
    fx.container.scale.setScalar(1 + Math.sin(time * 2.2) * 0.05);
  }
  const untilWave = WAVE_INTERVAL - (e.shockwaveTimer ?? 0) - fx.lead;
  fx.wave.visible = untilWave < WAVE_WARNING;
  if (fx.wave.visible) {
    const progress = Math.min(1, 1 - untilWave / WAVE_WARNING);
    fx.wave.material.opacity = 0.18 + 0.54 * progress;
  }
}

/** Seek the model directly on reconnect or after skipping any number of frames. */
export function syncBossVisuals(e: Entity, time: number) {
  const fx = e.transform && visuals.get(e.transform);
  if (!fx) return;
  fx.time = time;
  fx.lead = 0;
  drawBoss(e, fx);
}

/** Interpolate only presentation. A guest never advances authoritative attacks. */
export function animateBossMirror(e: Entity, dt: number) {
  const fx = e.transform && visuals.get(e.transform);
  if (!fx) return;
  fx.lead = Math.min(0.15, fx.lead + dt);
  drawBoss(e, fx);
}

// --- MAIN SYSTEM ---
/**
 * Main boss tick: spawn the boss at 8:00, drive its chase/attack/spawn logic,
 * resolve shockwave damage, and trigger victory if the boss escapes or is killed.
 *
 * @param {number} dt - delta time since last frame in seconds
 * @param {THREE.Scene} scene - the Three.js scene for spawning and VFX
 */
export function FinaleBossSystem(dt: number, scene: THREE.Scene) {
  const gameTime = getGameTime();

  // EARLY RETURN: Skip entirely if boss hasn't spawned and we're not close to spawn time
  if (!bossSpawned && gameTime < BOSS_SPAWN_TIME - 10) {
    return; // Nothing to do yet
  }

  const player = nearestLivingPlayer(bossEntity?.position ?? arenaCenter);
  if (!player || !player.health) return;

  // A. BOSS SPAWN CHECK (8:00)
  if (!bossSpawned && gameTime >= BOSS_SPAWN_TIME) {
    if (!spawnBoss(scene, player.position)) return;
    bossSpawned = true;
    dlog('[BOSS] SYSTEM CORRUPTION has emerged!');
  }

  // B. BOSS BEHAVIOR
  if (bossEntity) {
    // 0. Death check — a depleted boss is destroyed and the run is won.
    if (bossEntity.health && bossEntity.health.current <= 0) {
      dlog('[BOSS] SYSTEM CORRUPTION destroyed!');

      playExplosion();

      // The party defeated the boss. Include downed teammates in the win bonus.
      for (const pilot of world.with('isPlayer')) if (!pilot.away) awardCredits(pilot, 200);

      despawnBoss(scene);
      triggerVictory();
      return;
    }

    // 1. Slow chase toward the NEAREST LIVING player (co-op: don't lock onto a
    // downed ghost or only ever the first player entity).
    const aim = pursuitMap('boss').toward(bossEntity.position, player.position);
    const dx = aim.x - bossEntity.position.x;
    const dz = aim.z - bossEntity.position.z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    const approaching =
      (player.position.x - bossEntity.position.x) ** 2 +
        (player.position.z - bossEntity.position.z) ** 2 >
      4;
    if (approaching && dist > 0.0001) {
      const rate = 0.8 / Math.max(dist, 0.8 * dt);
      bossEntity.velocity.x = dx * rate;
      bossEntity.velocity.z = dz * rate;
    } else {
      const drag = 0.9 ** (dt * 60);
      bossEntity.velocity.x *= drag;
      bossEntity.velocity.z *= drag;
    }

    // Apply velocity
    bossEntity.position.x += bossEntity.velocity.x * dt;
    bossEntity.position.z += bossEntity.velocity.z * dt;

    if (bossEntity.velocity.lengthSq() > 0.01) {
      bossEntity.rotationY = Math.atan2(bossEntity.velocity.x, bossEntity.velocity.z);
    }
    bossEntity.barrageTimer = (bossEntity.barrageTimer ?? 0) + dt;
    bossEntity.shockwaveTimer = (bossEntity.shockwaveTimer ?? 0) + dt;
    if (bossEntity.barrageTimer >= BARRAGE_INTERVAL) {
      bossEntity.barrageTimer -= BARRAGE_INTERVAL;
      bossEntity.chargeTimer = CHARGE_DURATION - bossEntity.barrageTimer;
    } else if ((bossEntity.chargeTimer ?? 0) > 0) {
      bossEntity.chargeTimer = Math.max(0, (bossEntity.chargeTimer ?? 0) - dt);
      if (bossEntity.chargeTimer === 0) fireGlitchRing(scene, bossEntity.position);
    }
    if (bossEntity.shockwaveTimer >= WAVE_INTERVAL) {
      bossEntity.shockwaveTimer -= WAVE_INTERVAL;
      triggerShockwave(scene, bossEntity.position);
    }
    syncBossVisuals(bossEntity, gameTime);

    // 4. Continuous enemy spawning (every 2.5 seconds)
    if (!bossEntity.spawnTimer) bossEntity.spawnTimer = 0;
    bossEntity.spawnTimer += dt;

    if (bossEntity.spawnTimer >= 2.5) {
      bossEntity.spawnTimer -= 2.5;

      // Summons approach from the boss's side of the arena. Appearing
      // directly beside a player could deal contact damage during the reveal.
      const room = Math.min(3, reinforcementRoom());
      const heading = Math.atan2(
        bossEntity.position.z - player.position.z,
        bossEntity.position.x - player.position.x,
      );
      for (let i = 0; i < room; i++) {
        const point = finaleEntrance(player.position, activePilots, 0.5, heading);
        if (!point) continue;
        spawnEnemy(
          scene,
          point.x,
          point.z,
          Math.random() < 1 / 3 ? EnemyType.GLITCH : EnemyType.VIRUS,
        );
      }
    }

    // 5. Boss escape check (10:00)
    if (gameTime >= LEVEL_DURATION) {
      dlog('[BOSS] SYSTEM CORRUPTION is retreating...');
      despawnBoss(scene);
      triggerVictory();
    }
  }

  // C. SHOCKWAVE DAMAGE LOGIC (Runs for any active shockwave)
  // Co-op: the ring damages EVERY living player it passes through, not just the
  // first. Each player is evaluated independently and knocked back on their own.
  if (world.count('isBossShockwave') === 0) return;
  for (const sw of world.with('isBossShockwave')) {
    if (sw.lifeTimer === undefined || sw.maxLife === undefined) continue;

    const age = sw.lifeTimer / sw.maxLife;
    const currentRadius = age * (sw.shockwaveMaxRadius ?? WAVE_RADIUS);

    // Track who this ring has already struck so it hits each player exactly
    // once as it sweeps outward past them (not just the innermost one).
    if (!sw.hitList) sw.hitList = [];

    for (const p of activePilots) {
      if (p.away || !p.health || p.health.current <= 0) continue; // ghosts pass through
      if (p.id !== undefined && sw.hitList.includes(p.id)) continue;

      const dx = p.position.x - sw.position.x;
      const dz = p.position.z - sw.position.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (Math.abs(dist - currentRadius) >= 0.6) continue;

      if (hitPlayer(p, 15, 0.8, dx, dz, 10, 'wave') && p.id !== undefined) sw.hitList.push(p.id);
    }
  }
}

/** Nearest player with HP > 0 to a point, or null if the whole party is down. */
function nearestLivingPlayer(pos: THREE.Vector3): Entity | null {
  activePilots.length = 0;
  let best: Entity | null = null;
  let bestSq = Infinity;
  for (const p of world.with('isPlayer', 'position', 'health')) {
    if (p.away || !p.health || p.health.current <= 0) continue;
    activePilots.push(p);
    const dx = p.position.x - pos.x;
    const dz = p.position.z - pos.z;
    const d = dx * dx + dz * dz;
    if (d < bestSq) {
      bestSq = d;
      best = p;
    }
  }
  return best;
}

// --- BUILD BOSS VISUAL (shared by host spawn + client mirror) ---
/**
 * Construct the boss's visual hierarchy (core, plates, rings, spikes, shadow).
 *
 * @returns {THREE.Group} the assembled boss model group
 */
export function buildBossGroup(): THREE.Group {
  const group = new THREE.Group();

  const container = new THREE.Group();
  container.name = 'mesh_container';
  container.position.y = BOSS_SIZE * 0.45;
  group.add(container);

  // Central Core: inner glowing red energy sphere
  const innerCoreMat = new THREE.MeshStandardMaterial({
    color: 0xff0000,
    emissive: 0xff0000,
    emissiveIntensity: 2.0,
    roughness: 0.1,
    metalness: 0.9,
  });
  const innerCore = new THREE.Mesh(new THREE.SphereGeometry(BOSS_SIZE * 0.2, 16, 16), innerCoreMat);
  innerCore.name = 'innerCore';
  container.add(innerCore);

  // Volcanic dark metal protective plates (8 panels in a sphere shape with gaps)
  const plateMat = new THREE.MeshStandardMaterial({
    color: 0x111111,
    roughness: 0.8,
    metalness: 0.3,
  });
  const plateGeo = new THREE.BoxGeometry(BOSS_SIZE * 0.11, BOSS_SIZE * 0.11, BOSS_SIZE * 0.035);

  const platesGroup = new THREE.Group();
  platesGroup.name = 'platesGroup';

  const rotations = [
    [0, 0, 0],
    [Math.PI / 2, 0, 0],
    [-Math.PI / 2, 0, 0],
    [0, Math.PI / 2, 0],
    [0, -Math.PI / 2, 0],
    [0, Math.PI, 0],
    [Math.PI / 4, Math.PI / 4, 0],
    [-Math.PI / 4, -Math.PI / 4, 0],
  ];
  rotations.forEach((rot, idx) => {
    const pivot = new THREE.Group();
    pivot.name = `pivot_${idx}`;
    pivot.rotation.set(rot[0], rot[1], rot[2]);

    const plateMesh = new THREE.Mesh(plateGeo, plateMat);
    plateMesh.name = `plateMesh_${idx}`;
    plateMesh.position.set(0, 0, BOSS_SIZE * 0.22); // base distance
    pivot.add(plateMesh);

    platesGroup.add(pivot);
  });
  container.add(platesGroup);

  // Concentric Cages of different shapes
  // 1. Inner glowing red wireframe Box
  const wireMat1 = new THREE.MeshBasicMaterial({
    color: 0xff0033,
    wireframe: true,
    transparent: true,
    opacity: 0.8,
  });
  const ring1 = new THREE.Mesh(
    new THREE.BoxGeometry(BOSS_SIZE * 0.5, BOSS_SIZE * 0.5, BOSS_SIZE * 0.5),
    wireMat1,
  );
  ring1.name = 'ring1';
  container.add(ring1);

  // 2. Middle glowing orange wireframe Octahedron
  const wireMat2 = new THREE.MeshBasicMaterial({
    color: 0xff6600,
    wireframe: true,
    transparent: true,
    opacity: 0.6,
  });
  const ring2 = new THREE.Mesh(new THREE.OctahedronGeometry(BOSS_SIZE * 0.44), wireMat2);
  ring2.name = 'ring2';
  container.add(ring2);

  // 3. Outer glowing magenta/pink wireframe Icosahedron
  const wireMat3 = new THREE.MeshBasicMaterial({
    color: 0xff00aa,
    wireframe: true,
    transparent: true,
    opacity: 0.45,
  });
  const ring3 = new THREE.Mesh(new THREE.IcosahedronGeometry(BOSS_SIZE * 0.54, 1), wireMat3);
  ring3.name = 'ring3';
  container.add(ring3);

  // Menacing orbiting spikes
  const spikeGroup = new THREE.Group();
  spikeGroup.name = 'spikeGroup';
  const spikeGeo = new THREE.OctahedronGeometry(BOSS_SIZE * 0.06);
  spikeGeo.scale(1.0, 3.5, 1.0); // stretch to look like shard-spikes
  const spikeMat = new THREE.MeshStandardMaterial({
    color: 0x1a0505,
    roughness: 0.6,
    metalness: 0.8,
    emissive: 0x440000,
  });
  for (let i = 0; i < 6; i++) {
    const spike = new THREE.Mesh(spikeGeo, spikeMat);
    spike.name = `spike_${i}`;
    spikeGroup.add(spike);
  }
  container.add(spikeGroup);

  // Shadow
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(BOSS_SIZE * 0.35, 24),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45 }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.02;
  shadow.name = 'shadow';
  group.add(shadow);

  // Warnings are outside mesh_container so hit flashes never replace their
  // materials. The dashes preview the exact twelve lanes of the next volley.
  const warnings = new THREE.Group();
  warnings.position.y = -0.41;
  const points = new Float32Array(BOLT_COUNT * 6);
  for (let i = 0; i < BOLT_COUNT; i++) {
    const angle = (i * Math.PI * 2) / BOLT_COUNT;
    const x = Math.cos(angle),
      z = Math.sin(angle);
    const offset = i * 6;
    points[offset] = x * BOLT_OFFSET;
    points[offset + 2] = z * BOLT_OFFSET;
    points[offset + 3] = x * (BOLT_OFFSET + BOLT_SPEED * 2.5);
    points[offset + 5] = z * (BOLT_OFFSET + BOLT_SPEED * 2.5);
  }
  const lines = new THREE.BufferGeometry();
  lines.setAttribute('position', new THREE.BufferAttribute(points, 3));
  const paths = new THREE.LineSegments(
    lines,
    new THREE.LineDashedMaterial({
      color: 0xff674d,
      transparent: true,
      depthWrite: false,
      dashSize: 0.72,
      gapSize: 0.35,
    }),
  );
  paths.computeLineDistances();
  paths.name = 'barrageWarning';
  paths.visible = false;
  const wave = new THREE.Mesh(
    new THREE.RingGeometry(WAVE_RADIUS - 0.12, WAVE_RADIUS, 80),
    new THREE.MeshBasicMaterial({
      color: 0xd185ff,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  wave.rotation.x = -Math.PI / 2;
  wave.name = 'shockwaveWarning';
  wave.visible = false;
  warnings.add(paths, wave);
  group.add(warnings);
  visuals.set(group, { time: 0, lead: 0, container, ring1, ring2, ring3, warnings, paths, wave });
  return group;
}

// --- SPAWN BOSS (host / single-player authority) ---
function spawnBoss(scene: THREE.Scene, anchor: THREE.Vector3) {
  const site = finaleEntrance(anchor, activePilots, BOSS_CLEARANCE);
  if (!site) return false;
  const { x, z } = site;

  const group = buildBossGroup();
  group.position.set(x, 0.5, z);
  scene.add(group);

  playExplosion();

  bossEntity = world.add({
    isBoss: true,
    isEnemy: true,
    position: group.position,
    velocity: new THREE.Vector3(0, 0, 0),
    health: { current: BOSS_MAX_HEALTH, max: BOSS_MAX_HEALTH },
    transform: group,
    spawnTimer: 0,
    chargeTimer: 0, // Ensure chargeTimer is initialized
  });
  return true;
}

// --- CLIENT BOSS MIRROR ---
// Visual-only boss representation on a multiplayer client. The host owns the boss
// simulation; the client just renders its model and tracks its synced health so the
// boss bar and on-screen body stay in sync.
/**
 * Spawn a visual-only boss entity on a multiplayer client for rendering.
 *
 * @param {THREE.Scene} scene - the Three.js scene to add the boss model to
 * @param {number} x - spawn X position
 * @param {number} z - spawn Z position
 * @param {number} hpCurrent - current boss HP from host sync
 * @param {number} hpMax - max boss HP from host sync
 * @returns the spawned boss entity
 */
export function spawnClientBoss(
  scene: THREE.Scene,
  x: number,
  z: number,
  hpCurrent: number,
  hpMax: number,
) {
  const group = buildBossGroup();
  group.position.set(x, 0.5, z);
  scene.add(group);

  return world.add({
    isBoss: true,
    isEnemy: true,
    position: group.position,
    velocity: new THREE.Vector3(0, 0, 0),
    health: { current: hpCurrent, max: hpMax },
    transform: group,
    chargeTimer: 0,
  });
}

/**
 * Remove a client-side boss entity from the scene and the world.
 *
 * @param {THREE.Scene} scene - the Three.js scene to remove the boss model from
 * @param {Entity} entity - the boss entity to remove
 */
export function removeClientBoss(scene: THREE.Scene, entity: Entity) {
  const group = entity.transform;
  if (group) {
    scene.remove(group);
    // The boss owns its rig. Plates and spikes share resources.
    const resources = new Set<THREE.BufferGeometry | THREE.Material>();
    group.traverse((child) => {
      if (!(child instanceof THREE.Mesh || child instanceof THREE.LineSegments)) return;
      resources.add(child.geometry);
      const mat = child.material;
      if (mat instanceof THREE.Material) resources.add(mat);
    });
    for (const resource of resources) resource.dispose();
    visuals.delete(group);
  }
  world.remove(entity);
}

// --- DESPAWN BOSS ---
export function resetFinaleBoss(scene: THREE.Scene): void {
  bossEntity ??= world.with('isBoss').first ?? null;
  despawnBoss(scene);
  resetBoss();
}

function despawnBoss(scene: THREE.Scene) {
  if (!bossEntity) return;
  removeClientBoss(scene, bossEntity);
  bossEntity = null;
}

const shockwaveGeo = new THREE.RingGeometry(0.18, 0.2, 72);

/**
 * Fire a ring of glitch projectiles outward from a point (boss barrage attack).
 *
 * @param {THREE.Scene} scene - the Three.js scene to spawn projectiles into
 * @param {THREE.Vector3} pos - center position of the ring
 */
export function fireGlitchRing(scene: THREE.Scene, pos: THREE.Vector3) {
  for (let i = 0; i < BOLT_COUNT; i++) {
    const angle = (i / BOLT_COUNT) * Math.PI * 2;
    const dx = Math.cos(angle),
      dz = Math.sin(angle);
    spawnEnemyProjectile(
      scene,
      pos.x + dx * BOLT_OFFSET,
      pos.z + dz * BOLT_OFFSET,
      dx * BOLT_SPEED,
      dz * BOLT_SPEED,
      12,
      0xff3333,
    );
  }
}

/**
 * Spawn an expanding shockwave ring that damages and knocks back players it passes through.
 *
 * @param {THREE.Scene} scene - the Three.js scene to add the shockwave visual to
 * @param {THREE.Vector3} pos - center position of the shockwave
 */
export function triggerShockwave(scene: THREE.Scene, pos: THREE.Vector3, quiet = false) {
  const mat = new THREE.MeshBasicMaterial({
    color: 0xd185ff,
    depthWrite: false,
    transparent: true,
    opacity: 0.8,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(shockwaveGeo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.copy(pos);
  mesh.position.y = 0.1; // lie flat slightly above ground
  scene.add(mesh);

  if (!quiet) playExplosion();

  return world.add({
    isBossShockwave: true,
    isParticle: true,
    position: mesh.position,
    velocity: new THREE.Vector3(0, 0, 0),
    transform: mesh,
    lifeTimer: 0,
    maxLife: WAVE_LIFETIME,
    shockwaveMaxRadius: WAVE_RADIUS,
    ringGrow: WAVE_RADIUS / 0.2 - 1,
  });
}
