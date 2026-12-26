import { EVOLUTIONS } from './EvolutionRegistry';
import { Vector3 } from 'three';
import { world, type Entity, type PassiveSlot, type WeaponSlot } from './world';
import { getCharacter } from './CharacterRegistry';
import { getProtocol } from './ProtocolRegistry';
import { getWeaponStatsAtLevel, WEAPONS } from './WeaponRegistry';
import { getPassiveBonusesAtLevel, PASSIVES } from './PassiveRegistry';
import { getExploitById } from './ExploitRegistry';
import { getDefaultStats, type PlayerStats } from './PlayerStats';
import { SHOP_TRACKS } from './ShopRegistry';
import { uiState } from './UIState.svelte';

export interface Loadout {
  weapons: WeaponSlot[];
  spent?: number;
  heals?: number;
  chest?: number;
  passives: PassiveSlot[];
  exploits: (string | null)[];
  protocol: string;
  ranks: Record<string, number>;
}

export function getLoadout(p: Entity): Loadout {
  return {
    weapons: p.weaponSlots ?? [],
    passives: p.passiveSlots ?? [],
    spent: p.spentUpgrades ?? 0,
    heals: p.healthRecharges ?? 0,
    chest: p.lastChest ?? 0,
    exploits: (p.exploitSlots ?? []).map((e) => e?.id ?? null),
    protocol: p.isLocalPlayer ? uiState.activeProtocolId : (p.protocolId ?? ''),
    ranks: p.isLocalPlayer ? uiState.permanentUpgrades : (p.shopRanks ?? {}),
  };
}

/** The wire carries catalogue ids and ranks, never trusted combat stats. */
export function parseLoadout(raw: unknown): Loadout | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Loadout;
  if (
    !Array.isArray(data.weapons) ||
    !data.weapons.length ||
    data.weapons.length > 6 ||
    !Array.isArray(data.passives) ||
    data.passives.length > 7 ||
    !Array.isArray(data.exploits) ||
    data.exploits.length > 3 ||
    typeof data.protocol !== 'string' ||
    (data.protocol && !getProtocol(data.protocol)) ||
    !data.ranks ||
    typeof data.ranks !== 'object'
  )
    return null;
  const seen = new Set<string>();
  const weapons: WeaponSlot[] = [];
  const passives: PassiveSlot[] = [];
  for (const s of data.weapons) {
    if (
      !s ||
      typeof s.weaponId !== 'string' ||
      !Object.hasOwn(WEAPONS, s.weaponId) ||
      seen.has(s.weaponId) ||
      !Number.isInteger(s.level) ||
      s.level < 1 ||
      s.level > WEAPONS[s.weaponId].maxLevel
    )
      return null;
    seen.add(s.weaponId);
    weapons.push({ weaponId: s.weaponId, level: s.level });
  }
  for (const s of data.passives) {
    if (
      !s ||
      typeof s.passiveId !== 'string' ||
      !Object.hasOwn(PASSIVES, s.passiveId) ||
      seen.has(s.passiveId) ||
      !Number.isInteger(s.level) ||
      s.level < 1 ||
      s.level > PASSIVES[s.passiveId].maxLevel
    )
      return null;
    seen.add(s.passiveId);
    passives.push({ passiveId: s.passiveId, level: s.level });
  }
  // A scavenger chip is a world collectible and can sit on top of six slots.
  if (passives.length > 6 && !seen.has('scavenger_chip')) return null;
  for (const id of data.exploits) {
    if (id === null) continue;
    if (typeof id !== 'string' || !getExploitById(id) || seen.has(id)) return null;
    seen.add(id);
  }
  const ranks: Record<string, number> = {};
  for (const { id, max } of SHOP_TRACKS) {
    const value = data.ranks[id] ?? 0;
    if (!Number.isInteger(value) || value < 0 || value > max) return null;
    ranks[id] = value;
  }
  const { spent = 0, heals = 0, chest = 0 } = data;
  if (![spent, heals, chest].every((v) => Number.isSafeInteger(v) && v >= 0 && v <= 1e6))
    return null;
  return {
    weapons,
    passives,
    exploits: data.exploits,
    protocol: data.protocol,
    ranks,
    spent,
    heals,
    chest,
  };
}

/** The host never accepts raw health or extra picks from the wire. Spend
 * counts are monotone and bounded by earned levels plus host-issued rewards. */
export function canAffordLoadout(p: Entity, build: Loadout) {
  const { spent = 0, heals = 0, chest = 0 } = build;
  if (
    spent < (p.spentUpgrades ?? 0) ||
    spent > (p.level ?? 1) - 1 ||
    heals < (p.healthRecharges ?? 0) ||
    chest < (p.lastChest ?? 0) ||
    chest > (p.pendingChest?.n ?? p.lastChest ?? 0)
  )
    return false;
  if (p.protocolId && p.protocolId !== build.protocol) return false;
  if (build.exploits.filter(Boolean).length > (p.rootkitBudget ?? 0)) return false;
  if (
    p.protocolId &&
    SHOP_TRACKS.some((t) => (build.ranks[t.id] ?? 0) !== (p.shopRanks?.[t.id] ?? 0))
  )
    return false;
  let cost = heals;
  const starter = getCharacter(p.character ?? 'cypher').starterWeaponId;
  let hasStarter = false;
  for (const slot of build.weapons) {
    if (WEAPONS[slot.weaponId].isEvolved) {
      const path = EVOLUTIONS.find((e) => e.evolvedWeaponId === slot.weaponId);
      if (!path || !build.passives.some((s) => s.passiveId === path.passiveId)) return false;
      cost += WEAPONS[path.weaponId].maxLevel;
      if (path.weaponId === starter) hasStarter = true;
    } else {
      cost += slot.level;
      if (slot.weaponId === starter) hasStarter = true;
    }
  }
  for (const slot of build.passives) {
    if (slot.passiveId === 'scavenger_chip') {
      if (!p.scavengerEarned) return false;
    } else cost += slot.level;
  }
  return hasStarter && cost <= 1 + spent + (p.bonusUpgrades ?? 0);
}

/** A reload can beat the last input or world update. Recover only level
 * choices the authority still owes this pilot. All other rewards, including
 * recharges, evolutions and world pickups, must come from the live match. */
export function recoverLevelPicks(p: Entity, raw: unknown): Loadout | null {
  const saved = parseLoadout(raw);
  const current = parseLoadout(getLoadout(p));
  if (
    !saved ||
    !current ||
    !current.protocol ||
    saved.protocol !== current.protocol ||
    saved.chest !== current.chest ||
    saved.heals !== current.heals ||
    SHOP_TRACKS.some(({ id }) => saved.ranks[id] !== current.ranks[id]) ||
    current.exploits.some((id, i) => id !== (saved.exploits[i] ?? null)) ||
    saved.exploits.some((id, i) => id !== (current.exploits[i] ?? null)) ||
    !canAffordLoadout(p, saved)
  )
    return null;
  const spent = (saved.spent ?? 0) - (current.spent ?? 0);
  if (
    spent <= 0 ||
    saved.weapons.length < current.weapons.length ||
    saved.passives.length < current.passives.length
  )
    return null;
  let cost = 0;
  for (const [i, slot] of saved.weapons.entries()) {
    const old = current.weapons[i];
    if (old && (old.weaponId !== slot.weaponId || old.level > slot.level)) return null;
    const added = slot.level - (old?.level ?? 0);
    if (added && WEAPONS[slot.weaponId].isEvolved) return null;
    cost += added;
  }
  for (const [i, slot] of saved.passives.entries()) {
    const old = current.passives[i];
    if (old && (old.passiveId !== slot.passiveId || old.level > slot.level)) return null;
    const added = slot.level - (old?.level ?? 0);
    if (added && slot.passiveId === 'scavenger_chip') return null;
    cost += added;
  }
  return cost === spent ? saved : null;
}

/** Same order on the owner and authority, including the HP-changing protocols. */
export function recalculateStats(player: Entity) {
  const local = player.isLocalPlayer;
  const stats = getDefaultStats(local ? uiState.permanentUpgrades : player.shopRanks);
  const character = getCharacter(
    local ? uiState.selectedCharacter : (player.character ?? 'cypher'),
  );
  character.applyStats(stats);
  const protocol = getProtocol(local ? uiState.activeProtocolId : (player.protocolId ?? ''));
  protocol?.apply(stats);
  for (const slot of player.passiveSlots ?? []) {
    const bonuses = getPassiveBonusesAtLevel(slot.passiveId, slot.level);
    for (const [key, value] of Object.entries(bonuses)) {
      const stat = key as keyof PlayerStats;
      if (typeof stats[stat] === 'number' && typeof value === 'number') stats[stat] += value;
    }
  }
  player.stats = stats;
  const health = player.health;
  if (health) {
    const scale =
      protocol?.id === 'glass_kernel' ? 0.5 : protocol?.id === 'vampiric_cache' ? 0.8 : 1;
    const max = Math.max(30, Math.round((character.baseHp + stats.maxHealth) * scale));
    if (health.max !== max) {
      health.current = health.current >= health.max ? max : Math.min(max, health.current);
      health.max = max;
    }
  }
}

export function createWeapon(owner: Entity, weaponId: string, level = 1, initialDelay = 0) {
  const def = WEAPONS[weaponId],
    stats = getWeaponStatsAtLevel(weaponId, level);
  if (!def || !stats) return;
  return world.add({
    isWeapon: true,
    weaponId,
    ownerId: owner.id,
    position: new Vector3(),
    velocity: new Vector3(),
    weapon: {
      areaScale: stats.area / (def.baseArea || 1),
      cooldownTimer: initialDelay,
      fireRate: stats.cooldown,
      damage: stats.damage,
      bulletSpeed: def.baseSpeed,
      bulletColor: def.color,
      bulletLifetime: def.baseLifetime,
      category: def.category,
      bulletWidth: def.bulletWidth,
      bulletLength: def.bulletLength,
      visualStyle: def.visualStyle,
      bulletCount: stats.projectiles,
      bulletSpread: def.baseSpread,
      knockback: def.baseKnockback,
      bulletPierce: stats.pierce,
      bulletExplodeRadius: def.explodeRadius,
    },
  });
}

/** Apply a loadout change once. Unchanged guns retain their in-flight cooldown. */
export function syncWeapons(p: Entity) {
  const pending = new Map((p.weaponSlots ?? []).map((slot) => [slot.weaponId, slot.level]));
  const discard = new Set<string>();
  for (const w of world.with('isWeapon', 'weapon', 'ownerId')) {
    if (w.ownerId !== p.id || !w.weapon) continue;
    const id = w.weaponId ?? '';
    const level = pending.get(id);
    if (!level) {
      world.remove(w);
      discard.add(id);
      continue;
    }
    pending.delete(id);
    const stats = getWeaponStatsAtLevel(id, level);
    if (!stats) continue;
    const weapon = w.weapon;
    if (weapon.damage !== stats.damage || weapon.bulletCount !== stats.projectiles) discard.add(id);
    weapon.areaScale = stats.area / (WEAPONS[id].baseArea || 1);
    weapon.damage = stats.damage;
    weapon.bulletCount = stats.projectiles;
    weapon.bulletPierce = stats.pierce;
    weapon.fireRate = stats.cooldown;
  }
  if (discard.size)
    for (const orb of world.with('isOrbital', 'orbitalData')) {
      if (orb.orbitalData?.ownerId === p.id && discard.has(orb.weaponId ?? '')) {
        orb.transform?.removeFromParent();
        world.remove(orb);
      }
    }
  for (const [id, level] of pending) createWeapon(p, id, level, 0.1);
}

export function applyLoadout(p: Entity, build: Loadout) {
  p.spentUpgrades = build.spent ?? 0;
  p.healthRecharges = build.heals ?? 0;
  p.lastChest = build.chest ?? 0;
  if (p.pendingChest && p.lastChest >= p.pendingChest.n) p.pendingChest = undefined;
  p.weaponSlots = build.weapons;
  p.passiveSlots = build.passives;
  p.exploitSlots = Array.from(
    { length: 3 },
    (_, i) => getExploitById(build.exploits[i] ?? '') ?? null,
  );
  p.protocolId = build.protocol;
  p.shopRanks = build.ranks;
  if (p.isLocalPlayer) {
    uiState.activeProtocolId = build.protocol;
    uiState.showProtocolChoice = !build.protocol;
    uiState.weaponSlots = p.weaponSlots;
    uiState.passiveSlots = p.passiveSlots;
    uiState.exploitSlots = p.exploitSlots;
  }
  recalculateStats(p);
  syncWeapons(p);
}
