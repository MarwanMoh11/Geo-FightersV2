import { debugFlag, MAX_MODE } from '../core/debug';
import { areFlashesReduced, isMotionReduced } from '../core/SettingsManager';
import { publishInstances } from '../core/instances';
import { choosing } from './CombatPlayers';
import { renderVault } from './vaultArt';
import { markFireLanes, publishFireLanes } from './fireLanes';
import { world, type Entity } from '../core/world';
import * as THREE from 'three';
import { uiState } from '../core/UIState.svelte.ts';
import { EnemyType } from '../core/enemyTypes';
import {
  cachedEnemyGeometries,
  getEnemySolidMaterial,
  getEnemyGlowMaterial,
  pregenerateAllEnemyGeometries,
} from '../core/enemyModels';

let time = 0;

interface HordeBatch {
  solid: THREE.InstancedMesh;
  glow?: THREE.InstancedMesh;
  count: number;
}
const batches = new Map<EnemyType, HordeBatch>();
let shadowInstances: THREE.InstancedMesh | null = null;

// Ground aura ring under elites/minibosses: one instanced mesh total,
// tinted per type via instance color. Reads "dangerous" at a glance.
let eliteAuraInstances: THREE.InstancedMesh | null = null;
const MAX_ELITE_AURAS = 120;
const ELITE_AURA_COLORS: Partial<Record<EnemyType, number>> = {
  [EnemyType.ENFORCER]: 0x00ffcc,
  [EnemyType.COLOSSUS]: 0xffaa00,
  [EnemyType.WARDEN]: 0xff00cc,
  [EnemyType.WEAVER]: 0x66ffaa,
  [EnemyType.HYDRA]: 0xff2244,
  [EnemyType.OVERSEER]: 0xaa44ff,
};

// The normal horde is capped at 2,500 + 150 formation slots. Even a
// single-type wave fits without losing visible or collidable enemies.
const MAX_ENEMY_INSTANCES = 3000;

// Per-frame enemy list (materialized once for the instanced loop)
const _renderEnemies: Entity[] = [];

// --- ?enemydebug: on-screen readout of the enemy render pipeline (temporary) ---
// Add ?enemydebug to the URL to overlay live enemy-render state on the phone:
// world enemy count, how many made the render list, the instanced-mesh counts +
// visibility, the first enemy's real position vs its instance-matrix position
// (to catch "all stuck at origin"), the GPU backend, and any error thrown while
// rendering the horde. Costs nothing without the flag.
const ENEMY_DBG = debugFlag('enemydebug');
let _dbgEl: HTMLDivElement | null = null;
let _dbgErr = '';
let _dbgAcc = 0;
function gpuBackend(): string {
  const c = typeof document !== 'undefined' ? document.querySelector('canvas') : null;
  if (!c) return '?';
  // A WebGPU canvas can't return a webgl2 context; a WebGL one can.
  try {
    return c.getContext('webgl2') ? 'WebGL2' : 'WebGPU';
  } catch {
    return 'WebGPU';
  }
}

const SHADOW_DETAIL_MAX = 900;
function makeBatch(
  name: string,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  size: number,
  colored = true,
) {
  const mesh = new THREE.InstancedMesh(geometry, material, size);
  mesh.name = name;
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  if (colored) {
    // Allocate before shader compilation. Every live slot is filled before draw.
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(3 * size), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  }
  return mesh;
}

/** Compile batches during loading. A new scene reuses buffers and materials
 * without allocating another copy of the entire horde. */
export function prewarmEnemyMeshes(scene: THREE.Scene): void {
  if (!cachedEnemyGeometries.size) pregenerateAllEnemyGeometries();
  shadowInstances ??= makeBatch(
    'horde-shadows',
    new THREE.CircleGeometry(0.4, 16),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.4 }),
    MAX_ENEMY_INSTANCES,
    false,
  );
  eliteAuraInstances ??= makeBatch(
    'horde-elite-auras',
    new THREE.RingGeometry(0.42, 0.5, 32),
    new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    MAX_ELITE_AURAS,
  );
  function attach(mesh: THREE.InstancedMesh) {
    if (mesh.parent === scene) return;
    mesh.count = 0;
    scene.add(mesh);
  }
  attach(shadowInstances);
  attach(eliteAuraInstances);
  for (const type of Object.values(EnemyType)) {
    let batch = batches.get(type);
    if (!batch) {
      const shape = cachedEnemyGeometries.get(type);
      if (!shape) throw new Error('Missing horde geometry for ' + type);
      const solid = makeBatch(
        'horde-' + type,
        shape.solid,
        getEnemySolidMaterial(type),
        MAX_ENEMY_INSTANCES,
      );
      const glow =
        shape.glow &&
        makeBatch('horde-glow-' + type, shape.glow, getEnemyGlowMaterial(), MAX_ENEMY_INSTANCES);
      // Both passes always draw the same members in the same order.
      // Only their per-instance colours differ.
      if (glow) glow.instanceMatrix = solid.instanceMatrix;
      batch = { solid, glow, count: 0 };
      batches.set(type, batch);
    }
    attach(batch.solid);
    if (batch.glow) attach(batch.glow);
  }
}

// Reusable math objects to prevent per-frame allocations during rendering
const _tempPos = new THREE.Vector3();
const _tempScale = new THREE.Vector3();
const _tempRot = new THREE.Euler();
const _tempQuat = new THREE.Quaternion();
const _tempMat = new THREE.Matrix4();

// Avoid repeated sRGB conversions inside the per-enemy render pass.
const _COL_WHITE = new THREE.Color(0xffffff);
const _COL_FLASH = new THREE.Color(0xff4444);
const _COL_GLOW = new THREE.Color(0xdddddd);
const _COL_PHASE_HI = new THREE.Color(0xaa44ff);
const _COL_PHASE_LO = new THREE.Color(0x6622aa);
const _COL_WINDUP = new THREE.Color(0x88ffee);
const _COL_TELEGRAPH = new THREE.Color(0xff66cc);

// Elite aura hexes are data-driven, so they get a small memo instead.
const _auraColorCache = new Map<number, THREE.Color>();
function auraColorFor(hex: number): THREE.Color {
  let c = _auraColorCache.get(hex);
  if (c === undefined) {
    c = new THREE.Color(hex);
    _auraColorCache.set(hex, c);
  }
  return c;
}

// Ground-plane decals (blob shadows, elite auras) all use the same fixed
// -90° X rotation. Composing it per enemy per frame meant an Euler→quaternion
// conversion — six more trig calls each — for a value that never changes.
const _FLAT_QUAT = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));

/**
 * Per-frame render pass: syncs transforms, animates sub-meshes, and draws
 * the instanced enemy horde in one batched draw call per enemy type.
 *
 * @param {number} dt - delta time since last frame in seconds
 * @param {THREE.Scene} scene - the Three.js scene to render into
 */
export function RenderSystem(dt: number, scene: THREE.Scene) {
  time += dt;
  const calm = isMotionReduced();
  const dim = areFlashesReduced();
  const steady = dim || calm;

  // 1. Process individual scene graph transforms (players, boss, non-instanced objects)
  for (const entity of world.with('position', 'transform')) {
    if (!entity.transform) continue;

    // Lazy-initialize submesh reference cache on the transform
    if (!entity.transform.userData.cache) {
      const cache: Record<string, THREE.Object3D> = {};
      entity.transform.traverse((child) => {
        if (child.name) {
          cache[child.name] = child;
        }
      });
      entity.transform.userData.cache = cache;
    }
    const cache = entity.transform.userData.cache;

    // Sync Logic Position -> Visual Group Position (only if not an instanced enemy)
    // Instanced enemies sync their position inside the InstancedMesh matrices below.
    if (!entity.isEnemy || entity.isBoss) {
      entity.transform.position.copy(entity.position);
    } else {
      // For instanced enemies, sync logic coordinates to transform group locally (used for rotation angle calc)
      entity.transform.position.x = entity.position.x;
      entity.transform.position.z = entity.position.z;
    }

    // FACE MOVEMENT DIRECTION (3D Y-axis rotation)
    if (
      (entity.isPlayer || entity.isEnemy) &&
      entity.velocity &&
      entity.velocity.lengthSq() > 0.01
    ) {
      const targetAngle = Math.atan2(entity.velocity.x, entity.velocity.z);
      entity.transform.rotation.y = targetAngle;
    }

    // Preserve vertex colours, translucent cages and attack telegraphs on
    // hit. Replacing every material made a continuously hit boss a solid cube.
    if (entity.isPlayer || entity.isBoss) {
      const intensity =
        Math.max(0, Math.min(1, (entity.hitFlashTimer ?? 0) / 0.1)) * (dim ? 0 : calm ? 0.38 : 1);
      if (entity.hitFlashTimer) entity.hitFlashTimer = Math.max(0, entity.hitFlashTimer - dt);
      if (entity.isBoss) {
        const plate = cache['plateMesh_0']?.material;
        const core = cache['innerCore']?.material;
        if (plate instanceof THREE.MeshStandardMaterial)
          plate.emissive.setRGB(0.56 * intensity, 0.095 * intensity, 0.036 * intensity);
        if (core instanceof THREE.MeshStandardMaterial)
          core.emissive.setRGB(1, 0.26 * intensity, 0.08 * intensity);
      } else {
        // A fighter's rigid parts share its own material, so no traversal
        // or string comparison is needed per blink.
        const paint = cache['shell']?.material;
        if (paint instanceof THREE.MeshBasicMaterial) {
          const down = (entity.health?.current ?? 0) <= 0;
          const guarding =
            choosing(entity) && (!uiState.isMultiplayer || (entity.menuShield ?? 0) > 0);
          const invulnerable = (entity.invulnTimer ?? 0) > 0;
          if (down) {
            paint.opacity = 0.54;
            paint.color.setRGB(0.66, 0.73, 0.82);
          } else if (intensity > 0) {
            paint.opacity = 1;
            paint.color.setRGB(1 + intensity * 0.7, 1 - intensity * 0.68, 1 - intensity * 0.66);
          } else if (guarding) {
            paint.opacity = 0.76 + (steady ? 0 : 0.16 * Math.sin(time * 6));
            paint.color.setRGB(0.58, 1.05, 1.2);
          } else {
            paint.opacity = invulnerable ? 0.76 + (steady ? 0 : 0.16 * Math.sin(time * 10)) : 1;
            paint.color.setRGB(1, 1, 1);
          }
        }
      }
    }

    // Gentle Hover (apply to mesh container for non-instanced entities)
    if (
      !entity.isProjectile &&
      !entity.isParticle &&
      !entity.isXP &&
      !entity.isChest &&
      !entity.isBoss &&
      !entity.isEnemy // Instanced enemies calculate hover locally inside the instanced matrix composition
    ) {
      const container = cache['mesh_container'];
      if (container) {
        if (container.userData.baseY === undefined) {
          container.userData.baseY = container.position.y;
        }
        const hoverFreq = 3;
        const hoverAmp = 0.05;
        container.position.y = container.userData.baseY + Math.sin(time * hoverFreq) * hoverAmp;
      }
    }

    // Rig animation for players and the boss
    if (entity.transform) {
      const container = cache['mesh_container'];
      if (container) {
        if (entity.isPlayer) {
          // --- Animation state (Phase 1.5): theme personality + event timers ---
          const theme = container.userData.theme ?? {};
          const themeFlame = theme.flameScale ?? 1;
          const coreScaleAbs = theme.coreScaleAbs ?? 0.32;
          let gyroSpeed = theme.gyroSpeed ?? 1;

          const isDead = !!(entity.health && entity.health.current <= 0);
          // Death power-down: 0→1 over one second (tumble, sink, engines die)
          const deathT = isDead ? Math.min((container.userData.deathT ?? 0) + dt, 1) : 0;
          container.userData.deathT = deathT;

          // Overload: the whole rig visibly overdrives
          const ultActive =
            (entity.isLocalPlayer ? uiState.overloadActive : (entity.ultimateTime ?? 0) > 0) &&
            !isDead;
          if (ultActive) gyroSpeed *= 2.6;
          gyroSpeed *= 1 - deathT;

          // Fire recoil kick (stamped by WeaponSystem)
          let recoilK = 0;
          if (entity.recoilTimer !== undefined && entity.recoilTimer > 0) {
            entity.recoilTimer -= dt;
            recoilK = Math.max(0, entity.recoilTimer / 0.1);
          }

          // Level-up flourish (stamped by LootSystem): one sine arc of glory
          let lvlPulse = 0;
          if (entity.levelUpFxTimer !== undefined && entity.levelUpFxTimer > 0) {
            entity.levelUpFxTimer -= dt;
            const p = 1 - Math.max(0, entity.levelUpFxTimer) / 1.0;
            lvlPulse = Math.sin(p * Math.PI);
            gyroSpeed += lvlPulse * 6;
          }

          // Banking: roll into turns based on yaw rate (cosmetic, container-local)
          const yaw = entity.transform.rotation.y;
          let dYaw = yaw - (container.userData.lastYaw ?? yaw);
          if (dYaw > Math.PI) dYaw -= Math.PI * 2;
          else if (dYaw < -Math.PI) dYaw += Math.PI * 2;
          container.userData.lastYaw = yaw;
          const targetRoll = dt > 0 ? THREE.MathUtils.clamp((-dYaw / dt) * 0.055, -0.32, 0.32) : 0;
          const roll = THREE.MathUtils.lerp(
            container.userData.roll ?? 0,
            targetRoll * (1 - deathT),
            Math.min(1, dt * 7),
          );
          container.userData.roll = roll;

          // Hit flinch: brief scale punch while the hit flash is live
          const flinch =
            entity.hitFlashTimer && entity.hitFlashTimer > 0
              ? Math.min(1, entity.hitFlashTimer / 0.15)
              : 0;

          // Compose container-level body language
          container.scale.setScalar(1.22 * (1 + flinch * 0.14 + lvlPulse * 0.07));
          container.rotation.x = -0.22 * recoilK;
          container.rotation.z = roll + deathT * 0.55;
          container.position.z = -0.05 * recoilK;
          container.position.y -= deathT * 0.3; // sink below the hover set earlier

          // Core: idle breathing, hard pulse during overload, swell on level-up
          const core = cache['core'];
          if (core) {
            const pulse = ultActive ? 0.12 * Math.sin(time * 12) : 0.04 * Math.sin(time * 3);
            core.scale.setScalar(coreScaleAbs * (1 + pulse + lvlPulse * 0.18));
          }

          // Rotate the gyro stabilizer rings (rigs carry 0–3 of them)
          const gyroHRing = cache['gyroHRing'];
          const gyroVRing = cache['gyroVRing'];
          const gyroTRing = cache['gyroTRing'];
          if (gyroHRing) gyroHRing.rotation.y += dt * 2.5 * gyroSpeed;
          if (gyroVRing) gyroVRing.rotation.x += dt * 3.5 * gyroSpeed;
          if (gyroTRing) gyroTRing.rotation.y += dt * 3.0 * gyroSpeed;

          // Bob wings gently, and sweep back with speed. Each rig bakes its
          // own resting yaw into userData.baseYaw (0 for panels/pylons/fins).
          const leftWing = cache['leftWing'];
          const rightWing = cache['rightWing'];
          const speed = entity.velocity ? entity.velocity.length() : 0;
          const maxTilt = Math.min(speed * 0.08, 0.4);
          if (leftWing) {
            leftWing.rotation.z = Math.sin(time * 8) * 0.05;
            leftWing.rotation.y = (leftWing.userData.baseYaw ?? 0) - maxTilt;
          }
          if (rightWing) {
            rightWing.rotation.z = -Math.sin(time * 8) * 0.05;
            rightWing.rotation.y = (rightWing.userData.baseYaw ?? 0) + maxTilt;
          }

          // Flicker and pulse engine thruster flame cones (rigs may have a
          // single engine — each side is handled independently)
          const leftThruster = cache['leftThruster'];
          const rightThruster = cache['rightThruster'];
          if (leftThruster || rightThruster) {
            const leftInner = cache['leftFireInner'];
            const leftOuter = cache['leftFireOuter'];
            const rightInner = cache['rightFireInner'];
            const rightOuter = cache['rightFireOuter'];

            const flicker = steady ? 0.85 : 0.85 + Math.sin(time * 25.0) * 0.15;
            const speedScale = 1.0 + Math.min(speed * 0.15, 0.5);
            // Theme personality × overload flare × death fade
            const flameMult = themeFlame * (ultActive ? 1.5 : 1.0) * (1 - deathT);
            const scaleX = flicker * flameMult;
            const scaleY = flicker * flameMult;
            const scaleZ = flicker * speedScale * flameMult;

            if (leftInner) leftInner.scale.set(scaleX, scaleY, scaleZ);
            if (leftOuter) leftOuter.scale.set(scaleX, scaleY, scaleZ);
            if (rightInner) rightInner.scale.set(scaleX, scaleY, scaleZ);
            if (rightOuter) rightOuter.scale.set(scaleX, scaleY, scaleZ);
          }

          // Alternate bobbing for weapon barrels + recoil slide, around each
          // rig's own resting barrel position
          const leftBarrel = cache['leftBarrel'];
          const rightBarrel = cache['rightBarrel'];
          if (leftBarrel && rightBarrel) {
            if (leftBarrel.userData.baseZ === undefined) {
              leftBarrel.userData.baseZ = leftBarrel.position.z;
              rightBarrel.userData.baseZ = rightBarrel.position.z;
            }
            const slide = 0.06 * recoilK;
            leftBarrel.position.z = leftBarrel.userData.baseZ + Math.sin(time * 12) * 0.02 - slide;
            rightBarrel.position.z =
              rightBarrel.userData.baseZ - Math.sin(time * 12) * 0.02 - slide;
          }

          // Orbit shield shards/drones/dice (count + radius are per-rig;
          // flares out on level-up)
          const shieldGroup = cache['shieldGroup'];
          if (shieldGroup) {
            shieldGroup.rotation.y = time * 2.0;
            const shardCount = theme.shardCount ?? 3;
            const radius = (theme.shardRadius ?? 0.52) * (1 + lvlPulse * 1.1);
            for (let i = 0; i < shardCount; i++) {
              const shard = cache[`shieldShard_${i}`];
              if (shard) {
                const angle = (i / shardCount) * Math.PI * 2;
                shard.position.set(
                  Math.cos(angle) * radius,
                  Math.sin(time * 5 + i) * 0.05,
                  Math.sin(angle) * radius,
                );
                shard.rotation.x += dt * 1.5;
                shard.rotation.y += dt * 1.0;
              }
            }
          }
        } else if (entity.isBoss) {
          // Orbit giant spikes around the final boss
          const spikeGroup = cache['spikeGroup'];
          if (spikeGroup) {
            spikeGroup.rotation.y = time * 1.0;
            for (let i = 0; i < 6; i++) {
              const spike = cache[`spike_${i}`];
              if (spike) {
                const angle = (i / 6) * Math.PI * 2;
                const radius = 5.8;
                spike.position.set(
                  Math.cos(angle) * radius,
                  Math.sin(time * 3 + i) * 0.35,
                  Math.sin(angle) * radius,
                );
                spike.rotation.x = time * 0.6;
                spike.rotation.z = time * 0.9;
              }
            }
          }

          // Volcanic plate expansion/contraction (explodes outward during charging)
          const platesGroup = cache['platesGroup'];
          if (platesGroup) {
            const isCharging = (entity.chargeTimer ?? 0) > 0;
            const targetDist = isCharging ? 9 * 0.33 : 9 * 0.22;
            for (let i = 0; i < 8; i++) {
              const pivot = cache[`pivot_${i}`];
              if (pivot) {
                const plateMesh = cache[`plateMesh_${i}`];
                if (plateMesh) {
                  const currentDist = plateMesh.position.z;
                  plateMesh.position.z = THREE.MathUtils.lerp(currentDist, targetDist, dt * 8.0);
                }
              }
            }
          }
        }
      }
    }

    // Shadow Grounding (for non-instanced entities like players/boss)
    if (!entity.isEnemy || entity.isBoss) {
      const shadow = cache['shadow'];
      if (shadow) {
        shadow.position.y = -entity.position.y + 0.02;
      }
    }
  }

  // Isolate the horde pass so camera and UI updates still run if it fails.
  try {
    if (shadowInstances?.parent !== scene || eliteAuraInstances?.parent !== scene)
      prewarmEnemyMeshes(scene);
    for (const batch of batches.values()) batch.count = 0;
    let shadowCount = 0;
    let auraCount = 0;

    // Materialize the horde once (culling off-screen enemies in normal mode,
    // bypassed when ?max is active for stress-testing).
    const localPlayer = world.with('isLocalPlayer', 'position').first;
    const camPos = localPlayer?.position;
    const isMaxMode = MAX_MODE;
    const RENDER_DIST_SQ = isMaxMode ? Infinity : 80 * 80;

    _renderEnemies.length = 0;
    let vault: Entity | undefined;
    for (const e of world.with('isEnemy', 'position')) {
      if (e.isBoss) continue;
      if (camPos && !isMaxMode) {
        const dx = e.position.x - camPos.x;
        const dz = e.position.z - camPos.z;
        if (dx * dx + dz * dz > RENDER_DIST_SQ) continue;
      }
      if (e.isVault) {
        vault = e;
        if (e.hitFlashTimer) e.hitFlashTimer = Math.max(0, e.hitFlashTimer - dt);
        continue;
      }
      if (e.winding && e.abilityKind === 'ranged') markFireLanes(e);
      _renderEnemies.push(e);
    }
    renderVault(scene, vault);
    publishFireLanes(scene);
    const hordeCount = _renderEnemies.length;

    const drawShadows = isMaxMode || hordeCount <= SHADOW_DETAIL_MAX;

    for (const entity of _renderEnemies) {
      const type = entity.enemyType as EnemyType;
      const batch = batches.get(type);
      if (!batch || batch.count >= MAX_ENEMY_INSTANCES) continue;
      const { solid: solidMesh, glow: glowMesh, count } = batch;
      batch.count++;

      // Tick the hit flash here — instanced enemies have no scene-graph
      // traversal to do it, so without this they flash red forever.
      if (entity.hitFlashTimer !== undefined && entity.hitFlashTimer > 0) {
        entity.hitFlashTimer -= dt;
      }

      const size = entity.size ?? 1.0;
      // Golden-angle phase per entity breaks the hover lockstep that made the
      // whole horde bob as one rigid mass
      const phase = (entity.id ?? 0) * 2.399963;
      _tempPos.copy(entity.position);

      let scaleMult = 1.0;
      let rotX = 0;
      let rotZ = 0;
      let yawExtra = 0;
      let hoverY = calm ? 0 : Math.sin(time * 3 + phase) * 0.05;

      // Keep action cues independent of the optional idle animation.
      if (!calm)
        switch (type) {
          case EnemyType.GLITCH: {
            // Corrupted data: twitchy micro-jitter with rotation snaps
            const snap = Math.sin(time * 17 + phase * 7);
            if (snap > 0.86) {
              _tempPos.x += Math.sin(time * 53 + phase) * 0.06;
              yawExtra = snap > 0.93 ? 0.4 : -0.4;
            }
            break;
          }
          case EnemyType.VIRUS:
            // Organic pulsing ball, slowly tumbling
            scaleMult = 1 + 0.09 * Math.sin(time * 4.5 + phase);
            yawExtra = time * 0.9 + phase;
            break;
          case EnemyType.FIREWALL:
            // Heavy gate: stomping march instead of floating
            hoverY = Math.abs(Math.sin(time * 2.4 + phase)) * 0.12 - 0.03;
            rotZ = Math.sin(time * 2.4 + phase) * 0.045;
            break;
          case EnemyType.ENFORCER:
            // Disciplined patrol sway
            rotZ = Math.sin(time * 1.6 + phase) * 0.06;
            break;
          case EnemyType.COLOSSUS:
            // Slow massive heave with a breathing hull
            hoverY = Math.sin(time * 1.3 + phase) * 0.09;
            scaleMult = 1 + 0.04 * Math.sin(time * 1.3 + phase);
            break;
          case EnemyType.WARDEN:
            // Unstable phase-shifter: fast nervous wobble
            rotZ = Math.sin(time * 7 + phase) * 0.13;
            rotX = Math.cos(time * 5.3 + phase) * 0.08;
            break;
          case EnemyType.HYDRA:
            // Multi-node serpent undulation
            rotX = Math.sin(time * 2.2 + phase) * 0.09;
            hoverY = Math.sin(time * 2.2 + phase * 2) * 0.08;
            break;
          case EnemyType.OVERSEER:
            // Menacing slow breathing and drift rotation
            scaleMult = 1 + 0.05 * Math.sin(time * 1.4 + phase);
            // The eight rim plates point along the attack while locked.
            yawExtra = entity.winding ? 0 : 0.14 * Math.sin(time * 2);
            break;
          case EnemyType.SPITTER: {
            hoverY = Math.sin(time * 5 + phase) * 0.06;
            yawExtra = time * 0.4;
            rotZ = Math.sin(time * 2.8 + phase) * 0.04;
            break;
          }
          case EnemyType.STALKER: {
            const ds = entity.dashState;
            if (ds === 'windup') {
              scaleMult = 0.85;
              hoverY = -0.04;
            } else if (ds === 'dash') {
              hoverY = -0.02;
              rotZ = Math.sin(time * 30) * 0.05;
            } else {
              hoverY = Math.sin(time * 4 + phase) * 0.04;
              yawExtra = Math.sin(time * 1.5 + phase) * 0.1;
            }
            break;
          }
          case EnemyType.WEAVER: {
            hoverY = Math.sin(time * 1.8 + phase) * 0.07;
            yawExtra = time * 0.3;
            scaleMult = 1 + 0.03 * Math.sin(time * 1.8 + phase);
            break;
          }
        }

      if (entity.abilityKind === 'ranged' && entity.telegraph && entity.telegraph > 0) {
        scaleMult *= 1 + Math.min(0.2, entity.telegraph * 0.4);
      }

      // Spawn-in pop: ease-out-back from 0 over 0.35s (stamped in spawnEnemy)
      if (entity.spawnAnimTimer !== undefined && entity.spawnAnimTimer > 0) {
        entity.spawnAnimTimer -= dt;
        const p = 1 - Math.max(0, entity.spawnAnimTimer) / 0.35;
        const q = p - 1;
        scaleMult *= 1 + 2.7 * q * q * q + 1.7 * q * q;
      }

      // Hit reaction: brief scale punch alongside the red instance-color flash
      if (!steady && entity.hitFlashTimer && entity.hitFlashTimer > 0) {
        scaleMult *= 1 + 0.12 * Math.min(1, entity.hitFlashTimer / 0.15);
      }

      _tempPos.y = size * 0.35 + hoverY;
      _tempScale.setScalar(size * scaleMult);

      // Most of the horde only ever yaws — the per-type signatures above
      // leave rotX/rotZ at zero for every type except FIREWALL, ENFORCER,
      // WARDEN, HYDRA, SPITTER and STALKER. A Y-only quaternion is two trig
      // calls; routing it through Euler→quaternion costs six. Same result,
      // taken on the common path.
      if (rotX === 0 && rotZ === 0) {
        const half = ((entity.rotationY ?? 0) + yawExtra) * 0.5;
        _tempQuat.set(0, Math.sin(half), 0, Math.cos(half));
      } else {
        _tempRot.set(rotX, (entity.rotationY ?? 0) + yawExtra, rotZ);
        _tempQuat.setFromEuler(_tempRot);
      }
      _tempMat.compose(_tempPos, _tempQuat, _tempScale);

      const flashing = !dim && !!entity.hitFlashTimer && entity.hitFlashTimer > 0;

      solidMesh.setMatrixAt(count, _tempMat);
      solidMesh.setColorAt(count, flashing ? _COL_FLASH : _COL_WHITE);
      if (glowMesh) {
        let glowColor: THREE.Color;
        if (flashing) {
          glowColor = _COL_WHITE;
        } else if (entity.phased) {
          glowColor = steady || Math.sin(time * 25) > 0 ? _COL_PHASE_HI : _COL_PHASE_LO;
        } else if (entity.dashState === 'windup') {
          glowColor = _COL_WINDUP;
        } else if (entity.abilityKind === 'ranged' && entity.telegraph && entity.telegraph > 0) {
          glowColor = _COL_TELEGRAPH;
        } else {
          glowColor = _COL_GLOW;
        }
        glowMesh.setColorAt(count, glowColor);
      }

      // Elite/miniboss ground aura: flat pulsing ring at the enemy's feet
      const auraColor = ELITE_AURA_COLORS[type];
      if (auraColor !== undefined && eliteAuraInstances && auraCount < MAX_ELITE_AURAS) {
        _tempPos.set(entity.position.x, 0.05, entity.position.z);
        const auraScale = size * (calm ? 0.62 : 0.62 + 0.05 * Math.sin(time * 2.2 + phase));
        _tempScale.setScalar(auraScale);
        _tempMat.compose(_tempPos, _FLAT_QUAT, _tempScale);
        eliteAuraInstances.setMatrixAt(auraCount, _tempMat);
        eliteAuraInstances.setColorAt(auraCount, auraColorFor(auraColor));
        auraCount++;
      }

      if (drawShadows && shadowInstances && shadowCount < MAX_ENEMY_INSTANCES) {
        _tempPos.copy(entity.position);
        _tempPos.y = 0.02;

        _tempScale.set(size / 2, size / 2, size / 2);
        _tempMat.compose(_tempPos, _FLAT_QUAT, _tempScale);

        shadowInstances.setMatrixAt(shadowCount, _tempMat);
        shadowCount++;
      }
    }

    for (const { solid, glow, count } of batches.values()) {
      publishInstances(solid, count);
      if (glow) publishInstances(glow, count);
    }
    if (eliteAuraInstances) publishInstances(eliteAuraInstances, auraCount);
    if (shadowInstances) publishInstances(shadowInstances, shadowCount);
    _dbgErr = '';
  } catch (e) {
    if (!_dbgErr) console.error('Horde render failed', e);
    _dbgErr = String((e as Error)?.stack || e).slice(0, 320);
  }

  if (ENEMY_DBG) updateEnemyDebug(scene);
}

/** ?enemydebug overlay: surfaces the horde-render pipeline state on-screen. */
function updateEnemyDebug(scene: THREE.Scene): void {
  _dbgAcc += 1;
  if (_dbgAcc < 20) return; // ~3 Hz at 60fps — cheap
  _dbgAcc = 0;

  let worldEnemies = 0;
  let firstReal: THREE.Vector3 | null = null;
  for (const e of world.with('isEnemy', 'position')) {
    worldEnemies++;
    if (!firstReal) firstReal = e.position;
  }

  // Aggregate the instanced solid meshes: total drawn count, visibility, and the
  // first live instance's matrix translation (to detect "all stuck at origin").
  let solidTotal = 0;
  let anyVisible = false;
  let firstInst: string = '—';
  scene.traverse((o) => {
    const im = o as THREE.InstancedMesh;
    if (im.isInstancedMesh && (im.material as THREE.Material)?.type === 'MeshStandardMaterial') {
      solidTotal += im.count;
      if (im.visible && im.count > 0) anyVisible = true;
      if (firstInst === '—' && im.count > 0) {
        const a = im.instanceMatrix.array;
        firstInst = `${a[12].toFixed(0)},${a[14].toFixed(0)}`;
      }
    }
  });

  if (!_dbgEl) {
    _dbgEl = document.createElement('div');
    _dbgEl.style.cssText =
      'position:fixed;top:8px;right:8px;z-index:99999;background:rgba(0,0,0,.82);' +
      'color:#0f0;font:11px/1.35 monospace;padding:6px 8px;border-radius:4px;' +
      'pointer-events:none;white-space:pre;max-width:60vw;';
    document.body.appendChild(_dbgEl);
  }
  const real = firstReal ? `${firstReal.x.toFixed(0)},${firstReal.z.toFixed(0)}` : '—';
  _dbgEl.textContent =
    `backend   ${gpuBackend()}\n` +
    `enemies   ${worldEnemies} (world)\n` +
    `solidDraw ${solidTotal}  vis:${anyVisible}\n` +
    `1st real  ${real}\n` +
    `1st inst  ${firstInst}\n` +
    `err ${_dbgErr ? _dbgErr.split('\n')[0] : 'none'}`;
}
