/**
 * LootSystem - VS-Style Optimized XP Shard System
 *
 * Features:
 * 1. Magnet attraction toward player
 * 2. Screen-bound despawning with XP banking
 * 3. Tiered visuals (color/size based on value)
 * 4. Capped pools pay banked XP directly to the lowest-level living pilot
 */
import { world, type Entity } from '../core/world';
import { publishInstances } from '../core/instances';
import * as THREE from 'three';
import { triggerLevelUp } from './UpgradeSystem';
import { playCollect, playLevelUp } from '../core/audio';
import { uiState } from '../core/UIState.svelte.ts';
import { corruptionXp } from '../core/corruption';
import { growthMultiplier } from '../core/ShopRegistry';
import {
  bankXP,
  MAX_ACTIVE_XP,
  xpToAdvance,
  XP_DESPAWN_RADIUS_SQ,
  getBufferedXP,
  withdrawXP,
  XP_BANK_INSTALLMENT,
} from '../core/XPManager';

// --- PRECOMPUTED CONSTANTS ---
const MAGNET_RADIUS_SQ = 5.0 * 5.0;

let xpInstancedMesh: THREE.InstancedMesh | null = null;
const MAX_XP_INSTANCES = MAX_ACTIVE_XP;
const xpGeo = new THREE.BoxGeometry(1, 1, 1);
const xpBaseMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

const COLLECT_RADIUS_SQ = 1.5 * 1.5;
const MAGNET_FORCE = 80.0;
const FRICTION = 0.95;
const GRAVITY = 20.0;
const GROUND_Y = 0.3;

// Collect streak: rapid pickups climb in pitch (classic VS dopamine)
const STREAK_WINDOW = 1.0; // seconds between pickups to keep the streak
let collectStreak = 0;
let lastCollectTime = -Infinity;

const _activePlayers: Entity[] = [];

// Clock for client-side gem spin in LootRenderSystem
let lootRenderLast = performance.now();

// Reusable math objects to prevent per-frame allocations during rendering
const tempPosition = new THREE.Vector3();
const tempScale = new THREE.Vector3();
const tempRotation = new THREE.Euler();
const tempQuaternion = new THREE.Quaternion();
const tempMatrix = new THREE.Matrix4();
const tempColor = new THREE.Color();

function xpMultiplier(p: Entity) {
  return (
    corruptionXp(uiState.corruption) *
    growthMultiplier(p.isLocalPlayer ? uiState.permanentUpgrades : (p.shopRanks ?? {}))
  );
}

export function awardXP(p: Entity, value: number) {
  if (!Number.isFinite(value) || value <= 0 || p.away || !p.health || p.health.current <= 0) return;
  // A ten percent boost pays the same on ten single shards as on a
  // ten-point drop. Preserve the remainder across host changes.
  const raw = value * xpMultiplier(p) + (p.xpCarry ?? 0);
  const gain = Math.floor(raw + 1e-8);
  p.xpCarry = Math.max(0, raw - gain);
  p.xp = (p.xp ?? 0) + gain;
  if ((p.ultimateTime ?? 0) <= 0) {
    const charge = p.isLocalPlayer ? uiState.overloadCharge : (p.overcharge ?? 0);
    p.overcharge = Math.min(100, charge + (value / (p.xpMax ?? xpToAdvance(1))) * 20);
    if (p.isLocalPlayer) uiState.overloadCharge = p.overcharge;
  }
  if (p.isLocalPlayer) {
    const now = performance.now() / 1000;
    collectStreak = now - lastCollectTime < STREAK_WINDOW ? collectStreak + 1 : 0;
    lastCollectTime = now;
    playCollect(1 + Math.min(collectStreak, 12) * 0.05);
  }
  let gained = 0;
  if (!p.xpMax || p.xpMax < 1) p.xpMax = xpToAdvance(p.level ?? 1);
  while (p.xp >= p.xpMax) {
    p.xp -= p.xpMax;
    p.level = (p.level ?? 1) + 1;
    p.xpMax = xpToAdvance(p.level);
    gained++;
  }
  if (!gained) return;
  p.levelUpFxTimer = 1;
  if (p.isLocalPlayer) {
    playLevelUp();
    for (let i = 0; i < gained; i++) triggerLevelUp();
  }
}

export function LootSystem(dt: number, scene: THREE.Scene) {
  if (uiState.magnaPulseTimer > 0) uiState.magnaPulseTimer -= dt;

  // Find all alive players using a pre-allocated array to prevent GC allocations
  _activePlayers.length = 0;
  for (const p of world.with('isPlayer', 'position', 'xp', 'xpMax', 'score', 'level', 'stats')) {
    if (!p.away && (!p.health || p.health.current > 0)) {
      if (!p.isLocalPlayer && p.magnetTimer) p.magnetTimer = Math.max(0, p.magnetTimer - dt);
      _activePlayers.push(p);
    }
  }
  if (_activePlayers.length === 0) return;

  // Overflow must not depend on a free shard slot. A saturated pool can
  // persist for minutes. Send at most one level of overflow per tick and
  // rotate between equally levelled teammates by relative progress.
  const bank = getBufferedXP();
  if (bank > 0) {
    const target = _activePlayers.reduce((best, p) => {
      const level = p.level ?? 1,
        other = best.level ?? 1;
      if (level !== other) return level < other ? p : best;
      return (p.xp ?? 0) < (best.xp ?? 0) ? p : best;
    });
    const cost = target.xpMax ?? xpToAdvance(1);
    const multiplier = xpMultiplier(target);
    const remaining = Math.max(
      1,
      Math.ceil((cost - (target.xp ?? 0) - (target.xpCarry ?? 0)) / multiplier - 1e-8),
    );
    // A low-level pilot can be a single shard away from a draft. Waiting
    // for a 500-point bank could strand them with no reachable shards.
    if (bank >= Math.min(XP_BANK_INSTALLMENT, remaining)) {
      const limit = Math.max(1, Math.floor(cost / multiplier));
      awardXP(target, withdrawXP(Math.min(XP_BANK_INSTALLMENT, limit)));
    }
  }
  const damping = Math.pow(FRICTION, dt * 60),
    pulling = Math.pow(0.92, dt * 60);
  for (const xp of world.with('isXP', 'position', 'velocity', 'xpValue')) {
    // Find closest player to this XP shard
    let closestPlayer: Entity | undefined;
    let minDistanceSq = Infinity;
    let vacuum = false;

    for (const player of _activePlayers) {
      const dx = player.position.x - xp.position.x;
      const dz = player.position.z - xp.position.z;
      const distSq = dx * dx + dz * dz;
      const pullingAll =
        (player.isLocalPlayer ? uiState.magnaPulseTimer : (player.magnetTimer ?? 0)) > 0 ||
        (player.character === 'byte' && (player.ultimateTime ?? 0) > 0);
      // A shard within reach is collectable even if a teammate has a magnet.
      if (
        distSq < COLLECT_RADIUS_SQ ||
        (pullingAll && !vacuum) ||
        (pullingAll === vacuum && distSq < minDistanceSq)
      ) {
        vacuum = pullingAll;
        minDistanceSq = distSq;
        closestPlayer = player;
        if (distSq < COLLECT_RADIUS_SQ) break;
      }
    }

    if (!closestPlayer) continue;

    const px = closestPlayer.position.x;
    const pz = closestPlayer.position.z;
    const dx = px - xp.position.x;
    const dz = pz - xp.position.z;
    const distSq = minDistanceSq;

    // A. DESPAWN CHECK - Bank XP and remove shards too far from closest player
    if (!vacuum && distSq > XP_DESPAWN_RADIUS_SQ) {
      bankXP(xp.xpValue || 0);
      despawn(xp, scene);
      continue;
    }

    // B. COLLECTION (Early check)
    if (distSq < COLLECT_RADIUS_SQ) {
      // NEON SURGE: gems collected inside the surging district count double
      const surge = uiState.neonSurge;
      const inSurge =
        surge &&
        xp.position.x >= surge.x1 &&
        xp.position.x <= surge.x2 &&
        xp.position.z >= surge.z1 &&
        xp.position.z <= surge.z2;
      if (inSurge && xp.xpValue) xp.xpValue *= 2;
      if (xp.xpValue) awardXP(closestPlayer, xp.xpValue);
      despawn(xp, scene);
      continue;
    }

    // C. MAGNETISM (Only within radius - distance band optimization).
    // MAGNA-PULSE consumable: the radius becomes the whole map for a moment —
    // every gem streaks in at once (the genre's signature dopamine hit).
    const magnetMult = closestPlayer.stats?.magnet || 1.0;
    const effectiveMagnetRadiusSq = vacuum ? 1e9 : MAGNET_RADIUS_SQ * magnetMult * magnetMult;

    if (distSq < effectiveMagnetRadiusSq) {
      const invDist = 1.0 / Math.sqrt(distSq);
      const nx = dx * invDist;
      const nz = dz * invDist;

      // Ease the pull in with proximity (smoothstep)
      const closeness = 1 - distSq / effectiveMagnetRadiusSq; // 0 at edge, 1 at player
      const pull = closeness * closeness * (3 - 2 * closeness); // smoothstep
      const force = MAGNET_FORCE * (0.25 + 0.75 * pull);

      xp.velocity.x += nx * force * dt;
      xp.velocity.z += nz * force * dt;
      xp.velocity.x *= pulling;
      xp.velocity.z *= pulling;
    } else {
      xp.velocity.x *= damping;
      xp.velocity.z *= damping;
    }

    // D. GRAVITY (Simple bounce)
    if (xp.position.y > GROUND_Y) {
      xp.velocity.y -= GRAVITY * dt;
    } else {
      xp.position.y = GROUND_Y;
      if (xp.velocity.y < 0) {
        xp.velocity.y *= -0.5;
        if (Math.abs(xp.velocity.y) < 1) xp.velocity.y = 0;
      }
    }

    // E. MOVE
    xp.position.x += xp.velocity.x * dt;
    xp.position.y += xp.velocity.y * dt;
    xp.position.z += xp.velocity.z * dt;

    // F. SYNC VISUALS (rotation properties directly on the entity)
    xp.rotationY = (xp.rotationY ?? 0) + 3 * dt;
    xp.rotationX = (xp.rotationX ?? 0) + 2 * dt;
  }
}

/**
 * Draw the XP + credit instanced meshes. Runs for EVERYONE — the joining
 * player mirrors the host's XP/credit entities but never runs LootSystem's
 * simulation, so without this they saw no orbs at all.
 */
export function LootRenderSystem(scene: THREE.Scene): void {
  // Clients don't run LootSystem, so the gems' idle spin isn't advanced there —
  // do it here (host/solo already spun them in the simulation pass above).
  const spinOnRender = uiState.isMultiplayer && !uiState.isHost;
  const now = performance.now();
  const rdt = Math.min(0.05, (now - lootRenderLast) / 1000);
  lootRenderLast = now;

  // Scene change check: clear cached InstancedMesh if scene changes
  if (xpInstancedMesh && xpInstancedMesh.parent !== scene) {
    xpInstancedMesh = null;
  }

  // G. RENDER INSTANCED XP
  let xpCount = 0;
  for (const entity of world.with('isXP', 'particleColor')) {
    if (xpCount >= MAX_XP_INSTANCES) break;
    if (spinOnRender) {
      entity.rotationY = (entity.rotationY ?? 0) + 3 * rdt;
      entity.rotationX = (entity.rotationX ?? 0) + 2 * rdt;
    }

    if (!xpInstancedMesh) {
      xpInstancedMesh = new THREE.InstancedMesh(xpGeo, xpBaseMat, MAX_XP_INSTANCES);
      xpInstancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      xpInstancedMesh.frustumCulled = false; // Disable frustum culling

      const defaultColor = new THREE.Color(0xffffff);
      for (let i = 0; i < MAX_XP_INSTANCES; i++) {
        xpInstancedMesh.setColorAt(i, defaultColor);
      }

      scene.add(xpInstancedMesh);
    }

    tempPosition.copy(entity.position);
    tempScale.setScalar(entity.size ?? 0.6);
    tempRotation.set(entity.rotationX ?? 0, entity.rotationY ?? 0, 0);
    tempQuaternion.setFromEuler(tempRotation);
    tempMatrix.compose(tempPosition, tempQuaternion, tempScale);

    xpInstancedMesh.setMatrixAt(xpCount, tempMatrix);
    tempColor.setHex(entity.particleColor ?? 0xffffff);
    xpInstancedMesh.setColorAt(xpCount, tempColor);
    xpCount++;
  }

  if (xpInstancedMesh) publishInstances(xpInstancedMesh, xpCount);
}

function despawn(entity: Entity, scene: THREE.Scene) {
  if (entity.transform) scene.remove(entity.transform);
  world.remove(entity);
}
