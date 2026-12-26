import { Vector3, type Scene } from 'three';
import { readHits } from '../core/net/hitFeed';
import { spawnDamageNumber } from './DamageNumberSystem';
import type { Entity } from '../core/world';
import { uiState } from '../core/UIState.svelte';
import { spawnImpactFX } from './combatEffects';
import { playCollect, playContact } from '../core/audio';
import { aimingSalvo } from './salvo';

/** A joining pilot gets immediate contact feedback while the host owns HP,
 * velocity and drops. Render-only displacement decays during smoothing. */
export function mirrorImpact(p: Entity, enemy: Entity) {
  enemy.hitFlashTimer = 0.1;
  const v = p.velocity;
  if (!enemy.isBoss && !enemy.isVault && !aimingSalvo(enemy) && v.lengthSq() > 0) {
    const scale = p.projectile!.knockback / v.length();
    enemy.fxKickX = (enemy.fxKickX ?? 0) + v.x * scale;
    enemy.fxKickZ = (enemy.fxKickZ ?? 0) + v.z * scale;
  }
  if (p.ownerConnId === uiState.peerId) playContact();
}

const _collectStreak = { n: 0, last: -Infinity };
/**
 * Play the XP pickup blip when the host removes an XP gem that was next to the
 * local player. Rapid pickups climb in pitch for dopamine feedback.
 */
export function playLocalXpPickup(): void {
  const now = performance.now() / 1000;
  _collectStreak.n = now - _collectStreak.last < 1 ? _collectStreak.n + 1 : 0;
  _collectStreak.last = now;
  playCollect(1 + Math.min(_collectStreak.n, 12) * 0.05);
}

// Confirm nearby mirror deaths without playing a full explosion for each.
export function spawnClientDeathFx(pos: Vector3, color: number, scene: Scene): void {
  spawnImpactFX(pos, scene, undefined, color, 6);
  playContact(true);
}

const hitPosition = new Vector3();
function showHit(x: number, z: number, points: number, area: boolean, critical: boolean) {
  spawnDamageNumber(hitPosition.set(x, 0.5, z), points, area ? 'aoe' : 'enemy', critical);
}
export function showConfirmedHits(hits: number[]) {
  readHits(hits, showHit);
}
