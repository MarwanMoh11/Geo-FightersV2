import type { Threat } from '../core/runHistory';
import { advancePilotTimers, breakChain, MENU_SHIELD } from './pilotTimers';
/** One authority-side damage rule for contact, bolts, trains and shockwaves. */
import { Vector3 } from 'three';
import { creditWallet } from '../core/wallet';
import { world, type Entity } from '../core/world';
import { showToast, uiState } from '../core/UIState.svelte';
import { getCharacter } from '../core/CharacterRegistry';
import { getActiveExploitBehaviours } from '../core/ExploitRegistry';
import { playHurt } from '../core/audio';
import { haptics } from '../core/haptics';
import { emitParty } from '../core/net/party';
import { recordDamage } from '../core/ProgressManager';
import { spawnDamageNumber } from './DamageNumberSystem';
import { spawnBlastFX } from './combatEffects';

const impulse = new Vector3();
const owners = new Map<string, Entity>();
const leaks: Entity[] = [];
let local: Entity | undefined;
export const livingPlayers: Entity[] = [];

/** Materialize once before any system can award a kill, including confusion. */
export function prepareCombatFrame(dt = 0) {
  livingPlayers.length = leaks.length = 0;
  owners.clear();
  local = undefined;
  for (const p of world.with('isPlayer', 'health')) {
    if (p.connectionId) owners.set(p.connectionId, p);
    if (p.isLocalPlayer) local = p;
    if (!p.away && (p.health?.current ?? 0) > 0) {
      advancePilotTimers(p, dt, uiState.isMultiplayer && choosing(p));
      livingPlayers.push(p);
    } else if (p.combo) breakChain(p);
    if (p.isLocalPlayer && uiState.isMultiplayer)
      uiState.menuShield = Math.ceil(p.menuShield ?? MENU_SHIELD);
  }
  for (const e of world.with('isAnomaly')) if (e.anomalyType === 'leak') leaks.push(e);
}
export function ownerOf(id?: string) {
  return id ? owners.get(id) : local;
}
/** A neutral hazard rewards the closest living pilot, even after the host goes down. */
export function nearestPilot(position: Vector3) {
  let nearest: Entity | undefined;
  let best = Infinity;
  for (const p of livingPlayers) {
    if (p.away || !p.health || p.health.current <= 0) continue;
    const distance = position.distanceToSquared(p.position);
    if (distance < best) {
      nearest = p;
      best = distance;
    }
  }
  return nearest;
}
export function inLeak(x: number, z: number) {
  for (const zone of leaks) {
    const half = (zone.size ?? 6) / 2;
    if (Math.abs(x - zone.position.x) <= half && Math.abs(z - zone.position.z) <= half) return true;
  }
  return false;
}
export function awardCredits(p: Entity | undefined, value: number) {
  if (!p || (uiState.isMultiplayer && !uiState.isHost)) return 0;
  const amount = creditWallet(
    p,
    value,
    uiState.corruption,
    p.isLocalPlayer ? uiState.permanentUpgrades : (p.shopRanks ?? {}),
    uiState.gameTime,
  );
  if (p.isLocalPlayer) uiState.creditsCollected = p.runCredits ?? 0;
  return amount;
}
export function creditDamage(owner: Entity | undefined, amount: number) {
  if (!owner || amount <= 0) return;
  owner.runDamage = (owner.runDamage ?? 0) + amount;
  if (owner.isLocalPlayer) recordDamage(amount);
}

export function usingUltimate(p: Entity) {
  return p.isLocalPlayer ? uiState.overloadActive : (p.ultimateTime ?? 0) > 0;
}

/** Only the simulation authority consumes a full meter and rolls Flux's effect.
 * Retransmitting the same request through RTC and the relay is idempotent. */
export function activateOverload(p: Entity) {
  if (
    (uiState.isMultiplayer && !uiState.isHost) ||
    choosing(p) ||
    p.away ||
    p.isDiving ||
    (p.health?.current ?? 0) <= 0 ||
    usingUltimate(p) ||
    (p.isLocalPlayer ? uiState.overloadCharge : (p.overcharge ?? 0)) < 100
  )
    return false;
  p.overcharge = 0;
  p.ultimateTime = getCharacter(p.character ?? 'cypher').mechanic.duration;
  p.aftershockTimer = 0;
  const choices = ['nuke', 'frenzy', 'heal', 'gold'] as const;
  p.ultimateEffect =
    p.character === 'flux' ? choices[Math.floor(Math.random() * choices.length)] : '';
  p.ultimateEcho = p.character === 'flux' && Math.random() < 1 / 3;
  p.ultimateStarted = true;
  if (p.isLocalPlayer) syncLocalOverload(p);
  return true;
}
export function syncLocalOverload(p: Entity) {
  uiState.overloadActive = (p.ultimateTime ?? 0) > 0;
  uiState.overloadTimer = p.ultimateTime ?? 0;
  uiState.overloadCharge = p.overcharge ?? 0;
  uiState.fluxEffect = p.ultimateEffect ?? '';
}
export function choosing(p: Entity) {
  return p.isLocalPlayer
    ? uiState.showUpgrade ||
        uiState.showChestCeremony ||
        uiState.showProtocolChoice ||
        !!uiState.exploitTutorial ||
        uiState.gameState === 'PAUSED'
    : !!p.isUpgrading;
}
export function protectedPlayer(p: Entity) {
  return (
    p.isInvulnerable ||
    p.away ||
    (p.health?.current ?? 0) <= 0 ||
    (p.invulnTimer ?? 0) > 0 ||
    (choosing(p) && (!uiState.isMultiplayer || (p.menuShield ?? MENU_SHIELD) > 0)) ||
    (usingUltimate(p) && (p.character === 'ghost' || p.character === 'lash'))
  );
}

export function hitFeedback(
  p: Entity,
  damage: number,
  x: number,
  z: number,
  strength: number,
  saved = false,
) {
  if (p.character === 'titan') strength = 0;
  p.hitFlashTimer = 0.15;
  if (p.isLocalPlayer) {
    playHurt();
    haptics.hit();
    if (saved) {
      showToast('Hardlight Shell · Saved at 1 HP');
      spawnBlastFX(p.position, 3, 0x72ffde, 0.55);
    } else spawnDamageNumber(p.position, damage, 'player');
    uiState.damageFlash++;
    p.knockback ??= new Vector3();
    p.knockback.add(impulse.set(x, 0, z).normalize().multiplyScalar(strength));
  } else if (uiState.isHost && p.connectionId) {
    // Movement and its knockback are predicted by the owning client.
    p.netGrace = Math.max(3, p.netGrace ?? 0);
    emitParty('direct-event', {
      targetId: p.connectionId,
      eventType: 'player-hit',
      data: {
        d: damage,
        kx: Math.round(x * 100) / 100,
        kz: Math.round(z * 100) / 100,
        ks: strength,
        ...(saved ? { saved: true } : {}),
      },
    });
  }
}

export function hitPlayer(
  p: Entity,
  base: number,
  iframes: number,
  x: number,
  z: number,
  strength: number,
  source: Exclude<Threat, 'leak'> = 'swarm',
) {
  if (!p.health || protectedPlayer(p)) return false;
  const armor = (p.stats?.armor ?? 0) + (p.character === 'titan' && usingUltimate(p) ? 5 : 0);
  const barrier = (p.isLocalPlayer ? uiState.shrineArmorTimer : (p.armorTimer ?? 0)) > 0;
  const damage = Math.max(1, Math.round((base - armor) * (barrier ? 0.5 : 1)));
  const saved = applyDamage(p, damage, iframes, source);
  hitFeedback(p, damage, x, z, strength, saved);
  return true;
}

export const LEAK_DPS = 12;

/** Continuous damage bypasses armor. A leak cannot trigger charge-on-hit
 * on every frame, but the shell can still prevent the lethal tick. */
export function drainLeak(p: Entity, dt: number) {
  if (!p.health || protectedPlayer(p) || dt <= 0) return;
  if (applyDamage(p, LEAK_DPS * dt, 0, 'leak')) hitFeedback(p, 0, 0, 0, 0, true);
}

function applyDamage(p: Entity, damage: number, iframes: number, source: Threat) {
  if (!p.health) return false;
  breakChain(p);
  const { lastStand, chargeOnHit } = getActiveExploitBehaviours(p.exploitSlots);
  const charge = p.isLocalPlayer ? uiState.overloadCharge : (p.overcharge ?? 0);
  const lethal = damage + 1e-9 >= p.health.current;
  // Decide before banking this hit. The shell spends an already full meter
  // and cannot immediately recharge itself with the damage it prevented.
  const shell = lethal && charge >= 100 && !usingUltimate(p) ? lastStand : undefined;
  if (shell || (source !== 'leak' && !lethal && chargeOnHit && !usingUltimate(p))) {
    p.overcharge = shell ? 0 : Math.min(100, charge + chargeOnHit!.charge);
    if (p.isLocalPlayer) uiState.overloadCharge = p.overcharge;
  }
  p.health.current = shell ? 1 : lethal ? 0 : p.health.current - damage;
  p.downedBy = p.health.current <= 0 ? source : undefined;
  p.invulnTimer = shell ? Math.max(iframes, shell.grace) : iframes;
  return !!shell;
}
