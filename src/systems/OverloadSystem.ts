/**
 * OverloadSystem — per-character space-bar ultimates.
 *
 * Every character has a distinct overload, triggered at 100% charge:
 *  - CYPHER  System Reboot: massive shockwave — 500 dmg + 3s stun in 18u.
 *  - LASH    Static Field: leaves damaging spatial tears while sprinting (1.5× speed).
 *  - RAIL    Siege Mode: immobile bubble, weapons tick 4× faster.
 *  - NOVA    Singularity: gravity well that drags enemies in and grinds them.
 *  - BYTE    Salvage Vortex: vacuums every XP shard and credit on the field.
 *  - GHOST   Phase Shift: 4s untouchable phase-walk at 1.5× speed.
 *  - TITAN   Seismic Slam: instant 300 dmg quake + huge knockback + armor plate.
 *  - FLUX    Chaos Surge: roulette — nuke, weapon frenzy, full heal, or gold rush.
 *
 * Damage application is gated to solo/host (the host owns enemy HP in co-op);
 * visuals fire everywhere so the ult always LOOKS right on your screen.
 */

import { world, type Entity } from '../core/world';
import { uiState, announce } from '../core/UIState.svelte.ts';
import { getCharacter } from '../core/CharacterRegistry';
import * as THREE from 'three';
import { playExplosion, playCollect } from '../core/audio';
import { spawnBlastFX } from './combatEffects';
import { nearbyEnemies, shockBlast } from './CollisionSystem';
import { syncLocalOverload, awardCredits } from './CombatPlayers';

interface Channel {
  mesh?: THREE.Mesh;
  lash: number;
  echo: boolean;
}
const channels = new Map<Entity, Channel>();
export function resetOverloads() {
  for (const channel of channels.values()) channel.mesh?.removeFromParent();
  channels.clear();
}

// Geometries & Materials cached
const bubbleGeo = new THREE.SphereGeometry(1.8, 16, 16);
const bubbleMat = new THREE.MeshBasicMaterial({
  color: 0x00ff88,
  wireframe: true,
  transparent: true,
  opacity: 0.25,
});

const tearGeo = new THREE.ConeGeometry(0.4, 0.8, 4);
const tearMat = new THREE.MeshBasicMaterial({
  color: 0xff00ff,
  wireframe: true,
});

const wellGeo = new THREE.TorusGeometry(2.2, 0.12, 8, 40);
const wellMat = new THREE.MeshBasicMaterial({
  color: 0xaa66ff,
  transparent: true,
  opacity: 0.55,
});
const WELL_RADIUS = 16;
const PULSE_RADIUS = 5;
const WELL_RIM = 4.25;

// At full pull an enemy can cross the entire pulse between damage ticks.
// Ease toward a ring just inside the blast. Keep tangential motion and
// outward knockback inside it, with no displacement or player immunity.
function pullToRim(center: THREE.Vector3, dt: number) {
  const approach = dt > 0 ? -Math.expm1(-12 * dt) / dt : 12;
  for (const enemy of nearbyEnemies(center, WELL_RADIUS)) {
    if (enemy.isBoss || enemy.isICE || !enemy.health || enemy.health.current <= 0) continue;
    const { velocity, position } = enemy;
    const dx = center.x - position.x;
    const dz = center.z - position.z;
    const distanceSq = dx * dx + dz * dz;
    if (distanceSq <= WELL_RIM * WELL_RIM) {
      const inward = velocity.x * dx + velocity.z * dz;
      if (inward > 0) {
        const scale = inward / distanceSq;
        velocity.x -= dx * scale;
        velocity.z -= dz * scale;
      }
      continue;
    }
    const distance = Math.sqrt(distanceSq);
    const scale = Math.min(26, (distance - WELL_RIM) * approach) / distance;
    velocity.set(dx * scale, 0, dz * scale);
  }
}

function spawnRing(pos: THREE.Vector3, color: number, radius: number) {
  spawnBlastFX(pos, radius, color, 1);
}

const chaosNames: Record<string, string> = {
  nuke: 'CHAOS · OBLITERATE',
  frenzy: 'CHAOS · FRENZY',
  heal: 'CHAOS · RESTORE',
  gold: 'CHAOS · GOLD RUSH',
};

function begin(scene: THREE.Scene, p: Entity, authority: boolean, dt: number) {
  const channel: Channel = { lash: 0, echo: !!p.ultimateEcho };
  channels.set(p, channel);
  const char = p.character ?? 'cypher';
  const ability = getCharacter(char).mechanic;
  const effect = char === 'flux' ? p.ultimateEffect || 'frenzy' : char;
  if (char === 'rail') channel.mesh = new THREE.Mesh(bubbleGeo, bubbleMat);
  if (char === 'nova') {
    channel.mesh = new THREE.Mesh(wellGeo, wellMat);
    channel.mesh.rotation.x = -Math.PI / 2;
  }
  if (channel.mesh) scene.add(channel.mesh);

  // A checkpoint can contain a running ability. Restore its persistent visuals,
  // but never replay a slam, a full heal, or a payout after a host handoff.
  const justStarted = !!p.ultimateStarted;
  p.ultimateStarted = false;
  if (!justStarted && (authority || (p.ultimateTime ?? 0) < ability.duration - 0.45))
    return channel;
  if (p.isLocalPlayer)
    announce(
      (chaosNames[effect] ?? ability.name.toUpperCase()) + (channel.echo ? ' · ECHO READY' : ''),
    );
  cast(scene, p, effect, authority && justStarted, false);
  ability.onOverloadActivate?.({ player: p, scene, dt, authority });
  return channel;
}

function cast(scene: THREE.Scene, p: Entity, effect: string, damage: boolean, echo: boolean) {
  const pos = p.position;
  switch (effect) {
    case 'cypher':
    case 'nuke':
    case 'titan': {
      playExplosion();
      if (effect === 'titan') {
        spawnRing(pos, 0xff8844, 10);
        if (damage) shockBlast(p, scene, 10, 300, 2.5, 25);
      } else {
        const nuke = effect === 'nuke';
        const radius = echo ? 14 : 18;
        spawnRing(pos, nuke ? 0xff3377 : 0x00d5ff, radius);
        if (damage)
          shockBlast(p, scene, radius, echo ? 300 : nuke ? 600 : 500, nuke ? 2 : 3, nuke ? 10 : 0);
      }
      break;
    }
    case 'nova':
      spawnRing(pos, 0xaa66ff, WELL_RADIUS);
      break;
    case 'byte':
      playCollect(1.4);
      spawnRing(pos, 0xffcc00, 20);
      break;
    case 'ghost':
      spawnRing(pos, 0xccccff, 6);
      break;
    case 'frenzy':
      if (damage && echo) p.ultimateTime = (p.ultimateTime ?? 0) + 2;
      spawnRing(pos, 0xff3377, 8);
      break;
    case 'heal':
      if (damage && p.health) {
        p.health.current = Math.min(
          p.health.max,
          p.health.current + p.health.max * (echo ? 0.5 : 1),
        );
        p.invulnTimer = Math.max(p.invulnTimer ?? 0, echo ? 1 : 2);
      }
      spawnRing(pos, 0x00ff88, 8);
      break;
    case 'gold':
      playCollect(1.5);
      spawnRing(pos, 0xffd75e, 10);
      if (damage) awardCredits(p, echo ? 30 : 60);
      break;
  }
}

function channelAbility(scene: THREE.Scene, p: Entity, dt: number, authority: boolean) {
  const c = channels.get(p) ?? begin(scene, p, authority, dt);
  const char = p.character ?? 'cypher';
  // The pending flag travels with every snapshot. A promoted guest can
  // finish an armed echo, while a spent one only produces feedback.
  if (char === 'flux' && p.ultimateEffect) {
    const echo = authority
      ? p.ultimateEcho && (p.ultimateTime ?? 0) <= 4
      : c.echo && !p.ultimateEcho;
    if (echo) {
      if (authority) p.ultimateEcho = false;
      if (p.isLocalPlayer)
        announce((chaosNames[p.ultimateEffect] ?? 'CHAOS').replace('CHAOS', 'ECHO'));
      cast(scene, p, p.ultimateEffect, authority, true);
    }
    c.echo = !!p.ultimateEcho;
  }
  getCharacter(char).mechanic.onOverloadTick?.({ player: p, scene, dt, authority });
  const mesh = c.mesh;
  if (mesh) mesh.position.copy(p.position);
  if (char === 'rail' && mesh) {
    mesh.rotation.y += dt * 1.5;
    mesh.rotation.x += dt * 0.5;
  }
  if (char === 'lash') {
    c.lash += dt;
    if (c.lash >= 0.15) {
      c.lash -= 0.15;
      const tear = new THREE.Mesh(tearGeo, tearMat);
      tear.position.copy(p.position);
      tear.position.y = 0.4;
      tear.rotation.x = Math.PI;
      scene.add(tear);
      world.add({
        isLashTear: true,
        isParticle: true,
        ownerConnId: p.connectionId,
        position: tear.position.clone(),
        velocity: new THREE.Vector3(),
        transform: tear,
        lifeTimer: 0,
        maxLife: 3,
        hitList: [],
      });
    }
  }
  if (char === 'nova' && mesh) {
    mesh.position.y = 0.25;
    mesh.rotation.z += dt * 4;
    mesh.scale.setScalar((1 + Math.sin((p.ultimateTime ?? 0) * 8) * 0.12) * 2.2);
    if (!authority) return;
    pullToRim(p.position, dt);
    p.aftershockTimer = (p.aftershockTimer ?? 0) + dt;
    if (p.aftershockTimer >= 0.4) {
      p.aftershockTimer -= 0.4;
      shockBlast(p, scene, PULSE_RADIUS, 30, 0.3, 0);
    }
  }
  // Byte's collection priority lives in LootSystem. PlayerControlSystem,
  // WeaponSystem and hitPlayer consume the other continuous modifiers.
}

export function OverloadSystem(dt: number, scene: THREE.Scene) {
  const authority = !uiState.isMultiplayer || uiState.isHost;
  for (const p of world.with('isPlayer', 'health')) {
    const alive = (p.health?.current ?? 0) > 0;
    if (authority) {
      if (!alive) p.ultimateTime = 0;
      if ((p.ultimateTime ?? 0) <= 0) {
        p.ultimateStarted = false;
        p.ultimateEcho = false;
        p.ultimateEffect = '';
        if (alive && !p.away)
          p.overcharge = Math.min(
            100,
            (p.isLocalPlayer ? uiState.overloadCharge : (p.overcharge ?? 0)) + dt * 0.3,
          );
      }
    }
    if ((p.ultimateTime ?? 0) > 0 && alive && !p.away) channelAbility(scene, p, dt, authority);
    if (authority && (p.ultimateTime ?? 0) > 0) {
      p.ultimateTime = Math.max(0, (p.ultimateTime ?? 0) - dt);
      if (p.ultimateTime === 0) {
        p.ultimateEffect = '';
        p.ultimateEcho = false;
      }
    }
    if (p.isLocalPlayer && authority) syncLocalOverload(p);
  }
  for (const [p, c] of channels) {
    if ((p.ultimateTime ?? 0) > 0 && !p.away && p.id !== undefined && world.get(p.id) === p)
      continue;
    c.mesh?.removeFromParent();
    channels.delete(p);
  }
}
