import { turnBack } from './weaponMotion';
/** Resolve swept impacts in travel order, then contact and persistent damage.
 * Enemy death and VFX stay here so every weapon follows the same reward rules. */
import { world, type Entity } from '../core/world';
import * as THREE from 'three';
import { WEAPONS } from '../core/WeaponRegistry';
import { spawnXP, spawnEnemy } from '../core/factories';
import { EnemyType } from '../core/enemyTypes';
import { CombatGrid } from './combatGrid';
import {
  creditDamage,
  awardCredits,
  hitPlayer,
  inLeak,
  livingPlayers,
  ownerOf,
  protectedPlayer,
} from './CombatPlayers';
import { playExplosion, playContact } from '../core/audio';
import { recordVaultCracked, recordKill } from '../core/ProgressManager';
import { resolveFields, impactStatus, leaveField } from './fieldCombat';
import { getActiveExploitBehaviours } from '../core/ExploitRegistry';
import { advanceFields, placeField, triggerDeathEffects } from './weaponFields';
import {
  spawnChest,
  tryDropEliteChest,
  registerGuaranteedChestDrop,
  rollChestRarity,
} from './ChestSystem';
import { uiState, announce } from '../core/UIState.svelte.ts';
import { corruptionDamage } from '../core/corruption';
import { spawnDamageNumber } from './DamageNumberSystem';
import { addHit } from '../core/net/hitFeed';
import { extendChain } from './pilotTimers';
import { dlog } from '../core/debug';
import { spawnChainArc, spawnBlastFX, spawnImpactFX } from './combatEffects';
import { mirrorImpact } from './ClientCombatFxSystem';
import { sendDirectEvent } from '../core/network';

// --- REUSABLE VECTORS & ARRAYS (Zero GC pressure) ---
const _pushDir = new THREE.Vector3();
const _blastDir = new THREE.Vector3();
const impact = new THREE.Vector3();

// --- FRAME CACHES (materialized once, shared by every sweep) ---
const _enemies: Entity[] = [];
const grid = new CombatGrid();
const _weavers: Entity[] = [];

const AURA_RADIUS_SQ = 4.5 * 4.5;
const ABILITY_ENEMY_CAP = 2500;

// Elite/miniboss deaths punch a shockwave ring into the ground — trash keeps
// the cheap particle burst. Module scope, not a literal inside
// handleEnemyDeath: that ran on EVERY kill, allocating a six-key object
// hundreds of times a second at horde density to answer one lookup.
const ELITE_DEATH_RING: Record<string, number> = {
  enforcer: 0x00ffcc,
  colossus: 0xffaa00,
  warden: 0xff00cc,
  weaver: 0x66ffaa,
  hydra: 0xff2244,
  overseer: 0xaa44ff,
};

const ENEMY_CONTACT_COOLDOWN = 1.0;
const PLAYER_CONTACT_STAGGER = 0.15;
const CONTACT_DAMAGE: Record<string, number> = {
  virus: 4,
  glitch: 6,
  firewall: 12,
  spitter: 5,
  stalker: 8,
  enforcer: 14,
  warden: 10,
  weaver: 12,
  colossus: 18,
  hydra: 16,
  overseer: 20,
};

/** Segment against player disk. Pick first contact if the shot crosses two allies. */
function hitTime(b: Entity, p: Entity) {
  const x = b.prevShotX ?? b.position.x,
    z = b.prevShotZ ?? b.position.z;
  const vx = b.position.x - x,
    vz = b.position.z - z;
  const dx = p.position.x - x,
    dz = p.position.z - z;
  const outside = dx * dx + dz * dz - 1.4 * 1.4;
  if (outside <= 0) return 0;
  const dot = dx * vx + dz * vz;
  if (dot <= 0) return Infinity;
  const discriminant = dot * dot - (vx * vx + vz * vz) * outside;
  return discriminant < 0 ? Infinity : outside / (dot + Math.sqrt(discriminant));
}

export function CollisionSystem(scene: THREE.Scene, dt = 1 / 60) {
  // Match the exact sweep, chain and bounce order for local feedback.
  // The host alone commits statuses, HP, death and loot.
  const mirror = uiState.isMultiplayer && !uiState.isHost;
  _enemies.length = _weavers.length = 0;
  for (const enemy of world.with('isEnemy', 'health')) {
    if (enemy.isICE || !enemy.health || enemy.health.current <= 0) continue;
    _enemies.push(enemy);
    if (enemy.enemyType === 'weaver') _weavers.push(enemy);
  }
  grid.rebuild(_enemies);
  if (mirror) advanceFields(dt);
  else resolveFields(scene, grid, dt, applyDamage);
  for (const bullet of world.with('isProjectile', 'projectile', 'damage')) {
    if (bullet.isEnemyProjectile || !bullet.projectile || (bullet.visualOnly && !mirror)) continue;
    if (bullet.isOrbital && !bullet.transform?.visible) continue;
    const mod = bullet.projectile;
    if (bullet.isPulse) {
      impact.copy(bullet.position);
      explode(bullet, scene, mirror);
      continue;
    }
    const x = bullet.prevShotX ?? bullet.position.x,
      z = bullet.prevShotZ ?? bullet.position.z;
    const endX = bullet.position.x,
      endZ = bullet.position.z;
    let ended = false;
    const hits = grid.sweep(x, z, endX, endZ, bullet.hitRadius ?? 0.3);
    for (let i = 0; i < hits.length; i++) {
      const e = hits[i];
      if (!e.health || e.health.current <= 0 || e.phased || mod.hitList.includes(e.id!)) continue;
      const t = grid.hitTime(i);
      impact.set(x + (endX - x) * t, 0.5, z + (endZ - z) * t);
      if (resolveImpact(bullet, e, scene, mirror)) {
        ended = true;
        break;
      }
    }
    // Wall clipping sets lifeTimer to maxLife. Natural expiry is committed
    // by LifecycleSystem immediately after this final sweep.
    if (
      !ended &&
      mod.explodeRadius > 0 &&
      bullet.maxLife !== undefined &&
      (bullet.lifeTimer ?? 0) + dt >= bullet.maxLife
    ) {
      impact.copy(bullet.position);
      explode(bullet, scene, mirror);
    }
  }

  // Mirrors also record contacts. A promotion must not hit the same
  // target twice with a tear already intersecting it.
  for (const tear of world.with('isLashTear', 'hitList')) {
    for (const e of grid.near(tear.position.x, tear.position.z, 1.4)) {
      if (!tear.hitList || tear.hitList.includes(e.id!)) continue;
      tear.hitList.push(e.id!);
      if (mirror) continue;
      applyDamage(
        e,
        90,
        _pushDir.subVectors(e.position, tear.position),
        6,
        scene,
        'enemy',
        undefined,
        0xff33cc,
        tear.ownerConnId,
      );
    }
  }
  if (mirror) return;
  for (const b of world.with('isEnemyProjectile', 'damage')) {
    let first: Entity | undefined,
      best = Infinity;
    for (const p of livingPlayers) {
      if (protectedPlayer(p)) continue;
      const t = hitTime(b, p);
      if (t <= 1 && t < best) {
        first = p;
        best = t;
      }
    }
    if (first && hitPlayer(first, b.damage ?? 8, 0.8, b.velocity.x, b.velocity.z, 6, 'shot'))
      despawn(b, scene);
  }

  for (const p of livingPlayers) {
    if (protectedPlayer(p)) continue;
    for (const enemy of grid.near(p.position.x, p.position.z, 4.1)) {
      if ((enemy.contactCooldown ?? 0) > 0 || enemy.phased || enemy.isVault) continue;
      const dx = p.position.x - enemy.position.x,
        dz = p.position.z - enemy.position.z;
      const reach = enemy.isBoss ? 3.95 : 1.4 + (enemy.size ?? 1.5) * 0.25;
      if (dx * dx + dz * dz >= reach * reach) continue;
      const base =
        (enemy.isBoss ? 18 : (CONTACT_DAMAGE[enemy.enemyType ?? ''] ?? 5)) *
        corruptionDamage(uiState.corruption) *
        (enemy.wavePower ?? 1);
      if (!hitPlayer(p, base, PLAYER_CONTACT_STAGGER, dx, dz, 9, enemy.isBoss ? 'boss' : 'swarm'))
        continue;
      enemy.contactCooldown = ENEMY_CONTACT_COOLDOWN;
      if (!enemy.isBoss) {
        enemy.velocity.add(_pushDir.set(-dx, 0, -dz).normalize().multiplyScalar(5));
        enemy.stunTimer = 0.5;
      }
      break;
    }
  }
}
function explode(b: Entity, scene: THREE.Scene, mirror: boolean, direct?: Entity, consumed = true) {
  const m = b.projectile!,
    damage = b.damage ?? 1,
    color = b.color;
  // Stationary pulses have a dedicated range glyph in projectileVisuals.
  if (!b.isPulse) spawnBlastFX(impact, m.explodeRadius, color);
  if (mirror ? b.ownerConnId === uiState.peerId : ownerOf(b.ownerConnId)?.isLocalPlayer)
    playExplosion();
  if (mirror) {
    if (consumed) despawn(b, scene);
    return;
  }
  leaveField(b, impact.x, impact.z);
  for (const target of grid.near(impact.x, impact.z, m.explodeRadius)) {
    if (target.phased || target === direct || !target.health || target.health.current <= 0)
      continue;
    impactStatus(b, target);
    if (m.confusionDuration && !target.isBoss) {
      target.confusedTimer = m.confusionDuration;
      target.confusedBy = b.ownerConnId;
      target.hitFlashTimer = 0.2;
    } else if (damage > 0) {
      applyDamage(
        target,
        damage,
        _blastDir.subVectors(target.position, impact),
        m.knockback,
        scene,
        'aoe',
        b.weaponId,
        color,
        b.ownerConnId,
        m.critProc,
      );
    }
  }
  if (consumed) despawn(b, scene);
}

function closestTarget(origin: THREE.Vector3, radius: number, excluded: number[]) {
  let nearest: Entity | undefined,
    dist = Infinity;
  for (const e of grid.near(origin.x, origin.z, radius)) {
    if (e.phased || excluded.includes(e.id!)) continue;
    const d = e.position.distanceToSquared(origin);
    if (d < dist) {
      dist = d;
      nearest = e;
    }
  }
  return nearest;
}

/** True if this flight segment ends here (spent, detonated or redirected). */
function resolveImpact(b: Entity, e: Entity, scene: THREE.Scene, mirror: boolean): boolean {
  const m = b.projectile!,
    damage = b.damage ?? 1;
  const color = b.color ?? (b.weaponId ? WEAPONS[b.weaponId]?.color : undefined);
  m.hitList.push(e.id!);
  const { x: vx, z: vz } = b.velocity;
  const forward = vx * Math.sin(e.rotationY ?? 0) + vz * Math.cos(e.rotationY ?? 0);
  if (e.shieldArc && forward < -Math.cos(e.shieldArc / 2) * Math.hypot(vx, vz)) {
    spawnImpactFX(impact, scene, b.weaponId, 0x00ffcc, 2);
    if (--m.pierce > 0 && !m.explodeRadius) return false;
    despawn(b, scene);
    return true;
  }
  if (mirror) mirrorImpact(b, e);
  else impactStatus(b, e);
  if (!mirror && damage > 0)
    applyDamage(
      e,
      damage,
      b.velocity,
      m.knockback,
      scene,
      'enemy',
      b.weaponId,
      color,
      b.ownerConnId,
      m.critProc,
    );
  if (!mirror && ownerOf(b.ownerConnId)?.isLocalPlayer) playContact();
  spawnImpactFX(impact, scene, b.weaponId, color, 2);
  if (!m.pierceProcOnProc && !b.isOrbital) m.pierce--;
  let from = e;
  while (m.chainLeft && m.chainLeft > 0) {
    const target = closestTarget(from.position, m.chainRange ?? 8, m.hitList);
    if (!target) break;
    m.chainLeft--;
    m.hitList.push(target.id!);
    if (mirror) target.hitFlashTimer = 0.1;
    else
      applyDamage(
        target,
        Math.max(1, Math.round(damage * 0.5)),
        _pushDir.subVectors(target.position, from.position),
        m.knockback * 0.5,
        scene,
        'enemy',
        b.weaponId,
        color,
        b.ownerConnId,
      );
    spawnChainArc(from.position, target.position);
    from = target;
  }
  if (m.explodeRadius > 0) {
    const through =
      (b.weaponId === 'overclock_engine' || b.weaponId === 'runaway_singularity') && m.pierce > 0;
    explode(b, scene, mirror, e, !through);
    return !through;
  }
  if (m.pierce > 0 || m.pierceProcOnProc || b.isOrbital) return false;
  if (turnBack(b)) return true;
  if (m.ricochetLeft && m.ricochetLeft > 0) {
    if (b.weaponId === 'resonance_storm') {
      m.hitList.length = 0;
      m.hitList.push(e.id!);
    }
    const next = closestTarget(impact, b.weaponId === 'resonance_storm' ? 12 : 6, m.hitList);
    if (next) {
      // Travel to the new target. Marking it hit before arriving used to
      // make a ricochet visibly jump to its target without doing any damage.
      const speed = b.velocity.length() || 20;
      b.position.copy(impact);
      if (b.prevShotLife !== undefined && b.lifeTimer === b.maxLife) b.lifeTimer = b.prevShotLife;
      b.velocity.subVectors(next.position, impact).setY(0).normalize().multiplyScalar(speed);
      if (b.transform) b.transform.rotation.y = Math.atan2(b.velocity.x, b.velocity.z);
      b.damage = Math.max(1, Math.round(damage * (m.ricochetDamageMult ?? 0.6)));
      m.pierce = 1;
      m.ricochetLeft--;
      return true;
    }
  }
  despawn(b, scene);
  return true;
}

// The grid built at collision time is still valid when ultimates and
// tactical objectives run. Reuse it instead of scanning the horde per player.
export function nearbyEnemies(p: THREE.Vector3, radius: number) {
  return grid.near(p.x, p.z, radius);
}

/** Report the host's resolved roll to the pilot who fired. A guest may
 * predict the impact spark, but cannot know shield absorption or crits. */
function reportHit(
  owner: Entity | undefined,
  target: Entity,
  damage: number,
  variant: 'enemy' | 'aoe',
  critical = false,
) {
  if (owner?.connectionId && !owner.isLocalPlayer) {
    addHit(owner, target.position, damage, variant === 'aoe', critical);
  } else {
    spawnDamageNumber(target.position, damage, variant, critical);
  }
}

export function shockBlast(
  player: Entity,
  scene: THREE.Scene,
  radius: number,
  damage: number,
  stun: number,
  force: number,
) {
  for (const enemy of nearbyEnemies(player.position, radius)) {
    if (!enemy.health || enemy.health.current <= 0 || enemy.isICE) continue;
    creditDamage(player, Math.min(enemy.health.current, damage));
    enemy.health.current -= damage;
    enemy.hitFlashTimer = 0.15;
    reportHit(player, enemy, damage, 'aoe');
    if (enemy.isBoss) continue;
    enemy.stunTimer = Math.max(enemy.stunTimer ?? 0, stun);
    if (force)
      enemy.velocity.add(
        _blastDir
          .subVectors(enemy.position, player.position)
          .setY(0)
          .normalize()
          .multiplyScalar(force),
      );
    if (enemy.health.current <= 0)
      handleEnemyDeath(enemy, scene, '', 0x70edff, player.connectionId);
  }
}

function applyDamage(
  enemy: Entity,
  dmg: number,
  vel: THREE.Vector3,
  knockback: number,
  scene: THREE.Scene,
  variant: 'enemy' | 'aoe' = 'enemy',
  weaponId?: string,
  bulletColor?: number,
  killerConnId?: string,
  forcedCrit = false,
) {
  // Dead enemies take no further damage — the frame's materialized arrays can
  // hold an entity for a few more sweeps after it died this frame, and without
  // this guard a second hit would trigger death (XP/chest drops) twice.
  if (!enemy.health || enemy.health.current <= 0) return;

  const player = ownerOf(killerConnId);
  const luckMult = player?.stats?.luck || 1.0;

  // Roll for Critical Hit (base 5% chance, scaled by luck)
  const critChance = 0.05 * luckMult;
  const isCrit = forcedCrit || Math.random() < critChance;
  let finalDamage = isCrit ? Math.round(dmg * 2.5) : dmg;

  if (enemy.isBoss) {
    creditDamage(player, Math.min(enemy.health.current, finalDamage));
    enemy.health.current -= finalDamage;
    reportHit(player, enemy, finalDamage, variant, isCrit);
    enemy.hitFlashTimer = 0.1;
    return;
  }

  if (finalDamage > 0 && !enemy.abilityKind && _weavers.length > 0) {
    for (let wi = 0; wi < _weavers.length; wi++) {
      const w = _weavers[wi];
      if (!w.health || w.health.current <= 0) continue;
      const dx = enemy.position.x - w.position.x;
      const dz = enemy.position.z - w.position.z;
      if (dx * dx + dz * dz <= AURA_RADIUS_SQ && w.shieldHp && w.shieldHp > 0) {
        const absorbed = Math.min(finalDamage, w.shieldHp);
        w.shieldHp -= absorbed;
        finalDamage -= absorbed;
        if (finalDamage <= 0) break;
      }
    }
  }

  if (finalDamage <= 0) {
    enemy.hitFlashTimer = 0.1;
    return;
  }

  creditDamage(player, Math.min(enemy.health.current, finalDamage));
  enemy.health.current -= finalDamage;
  reportHit(player, enemy, finalDamage, variant, isCrit);

  // Juice
  enemy.hitFlashTimer = 0.1;
  _pushDir.copy(vel).normalize();
  _pushDir.y = 0;
  enemy.velocity.add(_pushDir.multiplyScalar(knockback));
  if (knockback !== 0) enemy.stunTimer = Math.max(enemy.stunTimer ?? 0, 0.2);

  // Death
  if (enemy.health.current <= 0) {
    handleEnemyDeath(enemy, scene, weaponId, bulletColor, killerConnId);
  }
}

/**
 * Process an enemy death: credit the kill, spawn XP/credits/chests, play death
 * VFX, and remove the entity from the world.
 *
 * @param {Entity} enemy - the enemy entity that was killed
 * @param {THREE.Scene} scene - the Three.js scene for death VFX
 * @param {string} [weaponId] - id of the weapon that dealt the killing blow
 * @param {number} [bulletColor] - color of the projectile for VFX
 * @param {string} [killerConnId] - connection id of the killing player (co-op credit)
 */
export function handleEnemyDeath(
  enemy: Entity,
  scene: THREE.Scene,
  weaponId = '',
  bulletColor = 0xb0b0b0,
  killerConnId?: string,
) {
  // The finale owns the boss. Area effects may kill an enemy already
  // returned by an outer sweep. Never award it or split it twice.
  if (enemy.isBoss || enemy.isICE || enemy.id === undefined || world.get(enemy.id) !== enemy)
    return;
  triggerDeathEffects(enemy);
  const player = ownerOf(killerConnId);
  if (player) {
    // Resolve the kill once here so chains, impact splash and fields use
    // the same owner as the score. A pool cannot seed more pools by itself.
    const pool = getActiveExploitBehaviours(player.exploitSlots).poolOnKill;
    if (pool && weaponId !== 'caustic_pool') {
      placeField(
        'caustic_pool',
        enemy.position.x,
        enemy.position.z,
        pool.radius,
        pool.dps,
        player.connectionId,
        0,
        pool.duration,
      );
    }
    player.kills = (player.kills ?? 0) + 1;
    extendChain(player);
    if (player.isLocalPlayer) {
      uiState.kills = player.kills;
      playContact(true);
      recordKill();
    }
  }

  spawnImpactFX(enemy.position, scene, weaponId, bulletColor, 6);
  spawnXP(scene, enemy.position.x, enemy.position.z, enemy.xpValue || 10);

  const type = enemy.enemyType;

  if (type === EnemyType.VIRUS && !enemy.noSplit && world.count('isEnemy') < ABILITY_ENEMY_CAP) {
    for (let i = 0; i < 2; i++) {
      if (world.count('isEnemy') >= ABILITY_ENEMY_CAP) break;
      const a = (i / 2) * Math.PI * 2 + Math.random();
      const frag = spawnEnemy(
        scene,
        enemy.position.x + Math.cos(a) * 0.5,
        enemy.position.z + Math.sin(a) * 0.5,
        EnemyType.VIRUS,
        0.5,
        1.3,
      );
      if (frag) {
        frag.velocity.set(Math.cos(a) * 4, 0, Math.sin(a) * 4);
        frag.noSplit = true;
      }
    }
  }

  if (type && ELITE_DEATH_RING[type] !== undefined) {
    spawnBlastFX(enemy.position, (enemy.size ?? 3) * 1.1, ELITE_DEATH_RING[type]);
  }
  const px = enemy.position.x;
  const pz = enemy.position.z;

  const luckMult = player?.stats?.luck || 1.0;

  // Data vault greed event: cracking it showers credits + guarantees a chest
  // (rarity rolls with time/luck but never below rare — it's the greed prize).
  if (enemy.isVault) {
    if (player?.isLocalPlayer) recordVaultCracked();
    else if (player?.connectionId)
      sendDirectEvent(player.connectionId, 'reward', { kind: 'vault' });
    announce('VAULT CRACKED');
    awardCredits(player, 96);
    registerGuaranteedChestDrop();
    const vaultRarity = rollChestRarity(luckMult + 0.5);
    spawnChest(scene, px, pz, vaultRarity === 'common' ? 'rare' : vaultRarity);

    // The vault reuses the firewall enemy type — skip the regular elite
    // credit/chest branches below or it would double-pay.
    despawn(enemy, scene);
    return;
  }

  // === CREDIT DROPS ===
  const insideLeakZone = inLeak(px, pz);
  const protocol = player?.isLocalPlayer ? uiState.activeProtocolId : player?.protocolId;
  const scavengerMult = protocol === 'scavenger_daemon' ? 3 : 1;
  const creditMultiplier = (insideLeakZone ? 5 : 1) * scavengerMult;

  // Basic: 12% * luck chance to drop 2 Credits.
  //
  // Trash is 95% of everything you kill, so it has to carry the wallet — at
  // the old 5%-for-1 a full 10-minute clear paid barely 100 credits while the
  // cheapest shop line costs 80 and the curve doubles per level. The run-end
  // extraction bonus (ProgressManager.computeExtractionBonus) carries the
  // rest; between them a clean run is worth roughly 2,000.
  if (Math.random() < 0.12 * luckMult) {
    awardCredits(player, 2 * creditMultiplier);
  }

  // Elites & Mini-bosses drop credits 100% of the time
  if (type === 'firewall' || type === 'enforcer' || type === 'warden') {
    const amt = (Math.floor(Math.random() * 11) + 12) * creditMultiplier; // 12-22 base
    awardCredits(player, amt);
  } else if (type === 'colossus') {
    const amt = (Math.floor(Math.random() * 26) + 50) * creditMultiplier; // 50-75 base
    awardCredits(player, amt);
  } else if (type === 'hydra') {
    awardCredits(player, 125 * creditMultiplier);
  } else if (type === 'overseer') {
    awardCredits(player, 250 * creditMultiplier);
  }

  // === CHEST DROPS BY ENEMY TYPE ===
  // Standard elites go through the chest governor (at most one chest per
  // cooldown window — firewalls spawn in packs late game and used to rain
  // chests). A denied drop pays credits instead so the kill still rewards.
  if (type === 'firewall' || type === 'enforcer' || type === 'warden') {
    if (tryDropEliteChest(scene, px, pz, luckMult)) {
      dlog(`[Chest] ${type} dropped a chest`);
    } else {
      awardCredits(player, 10 * creditMultiplier);
    }
  }
  // Mid-tier elite: also gated, but pays a bigger consolation.
  else if (type === 'colossus') {
    if (tryDropEliteChest(scene, px, pz, luckMult + 0.5)) {
      dlog(`[Chest] ${type} dropped a chest`);
    } else {
      awardCredits(player, 25 * creditMultiplier);
    }
  }
  // Mini-boss HYDRA: one guaranteed epic (was 3 rares — chained 3 ceremony
  // modals back-to-back) plus a credit bonus.
  else if (type === 'hydra') {
    registerGuaranteedChestDrop();
    spawnChest(scene, px, pz, 'epic');
    awardCredits(player, 80 * creditMultiplier);
    dlog(`[Chest] HYDRA dropped an epic chest`);
  }
  // Major boss OVERSEER: two epics (was 5 — five chained ceremonies and a
  // free full build) plus a credit bonus.
  else if (type === 'overseer') {
    registerGuaranteedChestDrop();
    spawnChest(scene, px - 1.5, pz, 'epic');
    spawnChest(scene, px + 1.5, pz, 'epic');
    awardCredits(player, 180 * creditMultiplier);
    dlog(`[Chest] OVERSEER dropped 2 epic chests`);
  }

  despawn(enemy, scene);
}

function despawn(entity: Entity, scene: THREE.Scene) {
  if (entity.transform) scene.remove(entity.transform);
  world.remove(entity);
}
