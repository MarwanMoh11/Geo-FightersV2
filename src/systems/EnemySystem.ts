import type * as THREE from 'three';
import { world, type Entity } from '../core/world';
import { uiState } from '../core/UIState.svelte.ts';
import { handleEnemyDeath } from './CollisionSystem';
import { creditDamage, ownerOf } from './CombatPlayers';
import { HordeGrid } from './hordeGrid';
import { pursuitMap } from './pursuit';

const CONFUSED_ATTACK_RANGE_SQ = 2 * 2;
const TELEPORT_THRESHOLD_SQ = 15 * 15;
const PREDICTION_RANGE_SQ = 50 * 50;
const players: Entity[] = [];
const confused: Entity[] = [];
const regular: Entity[] = [];
const defeated: Entity[] = [];
const defeatedBy: (string | undefined)[] = [];
// Resolve confusion first, while all possible targets are still at their
// indexed positions. Then move the surviving regular enemies.
const groups = [confused, regular];
const targets = new HordeGrid<Entity>(2);
const spacing = new HordeGrid<Entity>(0.5);
const defragBounds: number[] = [];

// Cache each square once per frame, including replicated fields on guests.
// An overlap grants a single pursuit bonus, never a boost to stored velocity.
function defragSpeed(x: number, z: number) {
  for (let i = 0; i < defragBounds.length; i += 4) {
    if (
      x >= defragBounds[i] &&
      x <= defragBounds[i + 1] &&
      z >= defragBounds[i + 2] &&
      z <= defragBounds[i + 3]
    )
      return 1.3;
  }
  return 1;
}

function living(enemy: Entity) {
  return !!enemy.health && enemy.health.current > 0;
}

function nearestPlayer(enemy: Entity) {
  let best = Infinity;
  let closest = players[0];
  for (const player of players) {
    const dx = player.position.x - enemy.position.x;
    const dz = player.position.z - enemy.position.z;
    const dist = dx * dx + dz * dz;
    if (dist < best) {
      closest = player;
      best = dist;
    }
  }
  return closest;
}

function reconcile(enemy: Entity, dt: number, gain: number, decay: number) {
  if (enemy.telegraph && enemy.telegraph > 0) {
    enemy.telegraph = Math.max(0, enemy.telegraph - dt);
  }
  if (enemy.netX !== undefined && enemy.netZ !== undefined) {
    const dx = enemy.netX - enemy.position.x;
    const dz = enemy.netZ - enemy.position.z;
    const t = dx * dx + dz * dz > TELEPORT_THRESHOLD_SQ ? 1 : gain;
    enemy.position.x += dx * t;
    enemy.position.z += dz * t;
  }

  if (enemy.fxKickX || enemy.fxKickZ) {
    const vx = enemy.fxKickX ?? 0;
    const vz = enemy.fxKickZ ?? 0;
    enemy.position.x += vx * ((1 - decay) / 6);
    enemy.position.z += vz * ((1 - decay) / 6);
    enemy.fxKickX = Math.abs(vx * decay) < 0.05 ? 0 : vx * decay;
    enemy.fxKickZ = Math.abs(vz * decay) < 0.05 ? 0 : vz * decay;
  }
}

/** Host-owned chase, confusion and separation, with nearby prediction on joiners. */
export function EnemySystem(dt: number, scene: THREE.Scene) {
  const predicting = uiState.isMultiplayer && !uiState.isHost;
  const relaySlow = uiState.relaySlowTimer > 0 ? 0.5 : 1;
  const frames = dt * 60;
  const gain = 1 - (1 - 10 / 60) ** frames;
  const kickDecay = Math.exp(-6 * dt);

  let viewer: Entity | undefined;
  players.length = 0;
  for (const p of world.with('isPlayer')) {
    if (p.away) continue;
    if (p.isLocalPlayer) viewer = p;
    if (!p.health || p.health.current > 0) players.push(p);
  }
  regular.length = 0;
  confused.length = 0;
  defeated.length = 0;
  defeatedBy.length = 0;
  spacing.clear();
  targets.clear();
  if (players.length === 0 && !predicting) return;

  defragBounds.length = 0;
  if (world.count('isAnomaly')) {
    for (const zone of world.with('isAnomaly')) {
      if (zone.anomalyType !== 'defrag') continue;
      const { x, z } = zone.position;
      const half = (zone.size ?? 6) / 2;
      defragBounds.push(x - half, x + half, z - half, z + half);
    }
  }

  for (const enemy of world.with('isEnemy')) {
    if (enemy.isICE || !living(enemy)) continue;
    if (!predicting && enemy.contactCooldown && enemy.contactCooldown > 0) {
      enemy.contactCooldown = Math.max(0, enemy.contactCooldown - dt);
    }
    if (enemy.isBoss) {
      regular.push(enemy);
      continue;
    }
    if (predicting) {
      reconcile(enemy, dt, gain, kickDecay);
      if (!players.length) continue;
      // The viewing pilot may be a spectator or appear after a teammate in
      // the ECS. Always reconcile far mirrors, but skip their local steering.
      if (viewer) {
        const dx = enemy.position.x - viewer.position.x;
        const dz = enemy.position.z - viewer.position.z;
        if (dx * dx + dz * dz > PREDICTION_RANGE_SQ) continue;
      }
    }

    if (enemy.chill) enemy.chill = Math.max(0, enemy.chill - dt * 0.65);
    if (enemy.iceMark && !enemy.chill) enemy.iceMark = undefined;
    if (enemy.isVault) {
      enemy.velocity.set(0, 0, 0);
      enemy.confusedTimer = 0;
    }
    if (!enemy.isVault && (enemy.confusedTimer ?? 0) > 0) confused.push(enemy);
    else {
      if (enemy.jamMark) enemy.jamMark = undefined;
      if (enemy.confusedBy) enemy.confusedBy = undefined;
      regular.push(enemy);
    }
  }

  if (confused.length) {
    for (const target of regular) {
      if (!target.phased) targets.add(target);
    }
  }

  // Preserve the 60 Hz tuning. Sum the decaying part of velocity over the
  // interval too, so a long frame covers the same distance as shorter steps.
  const turn = 1 - 0.8 ** frames;
  const turnTravel = (turn * 0.8) / (60 * (1 - 0.8));
  const friction = 0.9 ** frames;
  const coastTravel = ((1 - friction) * 0.9) / (60 * (1 - 0.9));
  const blinkChance = 1 - (1 - 0.004) ** frames;
  const routes = pursuitMap();

  for (const group of groups) {
    const hijacked = group === confused;
    for (const enemy of group) {
      if (enemy.isBoss || enemy.isVault || !living(enemy)) continue;
      const { position, velocity } = enemy;
      const activeTime = hijacked ? Math.min(dt, enemy.confusedTimer ?? 0) : 0;
      const controller = enemy.confusedBy;
      if (hijacked) {
        enemy.confusedTimer = (enemy.confusedTimer ?? 0) - activeTime;
        if (!enemy.confusedTimer) {
          enemy.jamMark = undefined;
          enemy.confusedBy = undefined;
        }
      }
      const stunned = (enemy.stunTimer ?? 0) > 0;
      if (stunned) enemy.stunTimer = Math.max(0, (enemy.stunTimer ?? 0) - dt);
      const artillery = enemy.enemyType === 'hydra' || enemy.enemyType === 'overseer';
      // A marked lane is a promise. Hold both position and yaw until the
      // salvo fires, including on a guest predicting between updates.
      if (artillery && enemy.winding) {
        velocity.set(0, 0, 0);
        continue;
      }
      if (enemy.phased) {
        velocity.x *= 1 - turn;
        velocity.z *= 1 - turn;
        continue;
      }

      const spitter = enemy.abilityKind === 'ranged' && enemy.enemyType === 'spitter';
      if ((enemy.dashState === 'dash' || spitter) && !stunned) {
        // Committed dashes and lunges keep their telegraphed line. A spitter
        // repositioning between attacks can walk around cover to reacquire.
        if (spitter && !enemy.lobbing && !hijacked) {
          const goal = nearestPlayer(enemy).position;
          const waypoint = routes.toward(position, goal);
          if (waypoint !== goal) {
            const dx = waypoint.x - position.x,
              dz = waypoint.z - position.z;
            const rate =
              ((enemy.moveSpeed ?? 2) * relaySlow) / Math.sqrt(dx * dx + dz * dz + 0.001);
            velocity.x = dx * rate;
            velocity.z = dz * rate;
          }
        }
        position.x += velocity.x * dt;
        position.z += velocity.z * dt;
      } else {
        const target = stunned
          ? undefined
          : hijacked
            ? targets.nearest(position, living)
            : nearestPlayer(enemy);
        if (!target) {
          position.x += velocity.x * coastTravel;
          position.z += velocity.z * coastTravel;
          velocity.x *= friction;
          velocity.z *= friction;
        } else {
          const waypoint = routes.toward(position, target.position);
          const dx = waypoint.x - position.x;
          const dz = waypoint.z - position.z;
          const distSq = dx * dx + dz * dz;
          if (
            hijacked &&
            !predicting &&
            waypoint === target.position &&
            distSq < CONFUSED_ATTACK_RANGE_SQ &&
            target.health
          ) {
            const damage = Math.min(target.health.current, 5 * activeTime);
            creditDamage(ownerOf(controller), damage);
            target.health.current -= damage;
            target.hitFlashTimer = 0.1;
            // The finale owns boss death and win conditions.
            if (target.health.current <= 0 && !target.isBoss) {
              defeated.push(target);
              defeatedBy.push(controller);
            }
          }

          const invLen = 1 / Math.sqrt(distSq + 0.001);
          // Heavy gunners close the gap from the spawn perimeter before
          // slowing to their usual pace inside firing range.
          const approach =
            artillery && position.distanceToSquared(target.position) > 16 * 16
              ? Math.max(2.7, enemy.moveSpeed ?? 0)
              : (enemy.moveSpeed ?? 2);
          const speed =
            approach *
            relaySlow *
            defragSpeed(position.x, position.z) *
            (enemy.chill ? 1 - 0.68 * enemy.chill : 1) *
            invLen;
          const vx = dx * speed;
          const vz = dz * speed;
          position.x += vx * dt + (velocity.x - vx) * turnTravel;
          position.z += vz * dt + (velocity.z - vz) * turnTravel;
          velocity.x += (vx - velocity.x) * turn;
          velocity.z += (vz - velocity.z) * turn;

          if (
            !predicting &&
            !hijacked &&
            enemy.enemyType === 'glitch' &&
            Math.random() < blinkChance
          ) {
            position.x += dx * invLen * 1.8;
            position.z += dz * invLen * 1.8;
            enemy.hitFlashTimer = 0.1;
          }
        }
      }

      spacing.add(enemy);
      // The host snapshot carries the real facing, including dash and shield
      // directions that a joiner's approximate steering cannot reproduce.
      if (
        (!predicting || enemy.netX === undefined) &&
        velocity.x * velocity.x + velocity.z * velocity.z > 0.01
      ) {
        enemy.rotationY = Math.atan2(velocity.x, velocity.z);
      }
    }
  }
  spacing.separate(dt);
  // Death can spawn enemies and drops. Apply these side effects after all AI.
  for (let i = 0; i < defeated.length; i++) {
    handleEnemyDeath(defeated[i], scene, 'signal_hijacker', 0xff8800, defeatedBy[i]);
  }
}
