import { pickupArt } from './lootArt';
import * as THREE from 'three';
import { creditDamage } from './CombatPlayers';
import { world, type Entity } from '../core/world';
import { uiState, announce } from '../core/UIState.svelte.ts';
import { playCollect, playLevelUp } from '../core/audio';
import { haptics } from '../core/haptics';
import { handleEnemyDeath } from './CollisionSystem';

const PICKUP_RADIUS = 1.7;
const BOMB_RADIUS = 26;
const bombRing = new THREE.RingGeometry(0.18, 0.2, 32);
const BOMB_DAMAGE = 60;

interface PickupStyle {
  color: number;
  label: string;
}
const PICKUP_STYLES: Record<string, PickupStyle> = {
  medkit: { color: 0x4dff88, label: 'MEDKIT' },
  magnet: { color: 0x36e6ff, label: 'MAGNA-PULSE' },
  bomb: { color: 0xff3d77, label: 'LOGIC BOMB' },
  key: { color: 0xffd75e, label: 'SKELETON KEY' },
};

const pickupMeshes = new Map<number, THREE.Group>();

/**
 * Per-frame pickup tick: animate floor pickups and collect them when a player
 * moves within range.
 *
 * @param {THREE.Scene} scene - the Three.js scene (used for bomb pickup VFX)
 */
function isHostOrSolo(): boolean {
  return !uiState.isMultiplayer || uiState.isHost;
}

/** Ids seen this frame — reused so the orphan sweep below costs no GC. */
const collectors: Entity[] = [];
const _liveIds = new Set<number>();

export function PickupSystem(scene: THREE.Scene): void {
  const now = performance.now() / 1000;
  // Collection is host-authoritative. Clients still run the loop for the mesh
  // animation — their pickups are mirrors of the host's (see network.ts), and
  // a client removing one locally would just have it reappear on the next
  // snapshot while the host still considered it uncollected.
  const collects = isHostOrSolo();
  _liveIds.clear();
  collectors.length = 0;
  if (collects && world.count('isPickup'))
    for (const p of world.with('isPlayer', 'health')) {
      if (!p.away && (p.health?.current ?? 0) > 0) collectors.push(p);
    }

  for (const pickup of world.with('isPickup', 'position')) {
    const id = pickup.id as number;
    _liveIds.add(id);
    let mesh = pickupMeshes.get(id);
    if (!mesh) {
      mesh = pickupArt(pickup.pickupType ?? 'medkit');
      pickupMeshes.set(id, mesh);
    }
    // The mesh may be parented to a scene that has since been torn down (a
    // breach dive swaps the whole scene out and disposes it). Re-adopt it.
    if (mesh.parent !== scene) scene.add(mesh);
    mesh.position.set(pickup.position.x, 0.9 + Math.sin(now * 3 + id) * 0.15, pickup.position.z);
    mesh.rotation.y = Math.sin(now * 1.5 + id) * 0.14;

    if (!collects) continue;

    let closest: Entity | undefined,
      nearest = PICKUP_RADIUS * PICKUP_RADIUS;
    for (const p of collectors) {
      const dx = p.position.x - pickup.position.x,
        dz = p.position.z - pickup.position.z;
      const d = dx * dx + dz * dz;
      if (d < nearest) {
        nearest = d;
        closest = p;
      }
    }
    if (closest) {
      applyPickup(pickup.pickupType ?? 'medkit', closest, scene);
      removePickupMesh(id);
      _liveIds.delete(id);
      world.remove(pickup);
    }
  }

  // Orphan sweep: the mesh cache is keyed by entity id and only ever pruned on
  // collection. Any other path that drops a pickup entity (a run reset, a
  // co-op mirror expiring, a dive teardown) used to strand its mesh in the
  // scene as a permanently-hovering, permanently-uncollectable pickup.
  if (pickupMeshes.size !== _liveIds.size) {
    for (const id of pickupMeshes.keys()) {
      if (!_liveIds.has(id)) removePickupMesh(id);
    }
  }
}

/** Drop a pickup's mesh (collected, or the host stopped reporting it). */
export function removePickupMesh(id: number): void {
  const mesh = pickupMeshes.get(id);
  if (mesh) {
    mesh.parent?.remove(mesh);
    pickupMeshes.delete(id);
  }
}

/**
 * HOST/SOLO: apply a pickup to whoever walked into it.
 *
 * Split in two because half of these effects are *world* state the host owns
 * (health, the logic bomb's damage) and half are *that player's own* state
 * living in their local uiState (the magna-pulse timer, the skeleton key
 * counter). Applying the second half here would have credited the host — a
 * joiner picking up a skeleton key literally handed it to the host instead.
 */
function applyPickup(type: string, player: Entity, scene: THREE.Scene): void {
  const style = PICKUP_STYLES[type] ?? PICKUP_STYLES.medkit;

  // --- world effects: host-authoritative, replicated by the normal sync ---
  switch (type) {
    case 'medkit':
      if (player.health) {
        player.health.current = Math.min(player.health.current + 30, player.health.max);
      }
      break;
    case 'bomb': {
      const playerPos = player.position!;
      spawnBombRing(scene, playerPos, style.color);
      // Materialized: handleEnemyDeath both removes the current enemy AND can
      // ADD entities (a VIRUS splits into two fragments) to the very index Set
      // being iterated. Newly-inserted entries are visited by a live Set
      // iterator, so the fragments spawned inside the blast were being deleted
      // by the same blast on the frame they appeared.
      for (const enemy of [...world.with('isEnemy', 'position', 'health')]) {
        if (!enemy.health || enemy.isICE || enemy.health.current <= 0) continue;
        const dx = enemy.position.x - playerPos.x;
        const dz = enemy.position.z - playerPos.z;
        if (dx * dx + dz * dz > BOMB_RADIUS * BOMB_RADIUS) continue;
        creditDamage(player, Math.min(enemy.health.current, BOMB_DAMAGE));
        enemy.health.current -= BOMB_DAMAGE;
        enemy.stunTimer = 1.5;
        enemy.hitFlashTimer = 0.15;
        if (enemy.health.current <= 0 && !enemy.isBoss)
          handleEnemyDeath(enemy, scene, undefined, style.color, player.connectionId);
      }
      break;
    }
    default:
      break;
  }

  // --- personal effects: they belong to the collector, wherever they are ---
  if (type === 'magnet') player.magnetTimer = 10;
  if (type === 'key') player.keysHeld = (player.keysHeld ?? 0) + 1;
  if (player.isLocalPlayer) {
    applyPickupLocal(type, scene);
  } else if (player.connectionId) {
    notifyPickup(player.connectionId, type);
  }
}

/**
 * The collector's own side of a pickup: their uiState, their audio, their
 * banner. Runs on whichever machine owns that player — directly on the host
 * for the host, or via the targeted `pickup-collect` event for a joiner.
 */
export function applyPickupLocal(type: string, scene: THREE.Scene | null): void {
  const style = PICKUP_STYLES[type] ?? PICKUP_STYLES.medkit;
  haptics.reward();
  switch (type) {
    case 'medkit':
      playCollect(1.2);
      break;
    case 'magnet':
      uiState.magnaPulseTimer = 10.0;
      announce('MAGNA-PULSE — XP VACUUM');
      break;
    case 'bomb': {
      // The blast itself is the host's; a joiner still gets the shockwave ring
      // drawn at their own feet so the pickup reads as theirs.
      const me = world.with('isLocalPlayer', 'position').first;
      if (scene && me?.position && uiState.isMultiplayer && !uiState.isHost) {
        spawnBombRing(scene, me.position, style.color);
      }
      announce(style.label);
      break;
    }
    case 'key':
      uiState.skeletonKeys++;
      playLevelUp();
      announce(style.label);
      break;
    default:
      break;
  }
}

/** Expanding shockwave ring for the logic bomb. */
function spawnBombRing(scene: THREE.Scene, at: THREE.Vector3, color: number): void {
  const ringMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.8,
    side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(bombRing, ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(at.x, 0.3, at.z);
  scene.add(ring);
  world.add({
    isParticle: true,
    position: at.clone(),
    velocity: new THREE.Vector3(),
    transform: ring,
    lifeTimer: 0,
    maxLife: 0.5,
    ringGrow: BOMB_RADIUS / 0.2 - 1,
  });
}

/** Late-bound so PickupSystem doesn't statically import the network layer. */
let notifyPickup: (connId: string, type: string) => void = () => {};
export function bindPickupNet(fn: (connId: string, type: string) => void): void {
  notifyPickup = fn;
}

/** Clean up on restart. */
export function resetPickups(): void {
  for (const mesh of pickupMeshes.values()) {
    mesh.parent?.remove(mesh);
  }
  pickupMeshes.clear();
}
