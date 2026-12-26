import { isThreat } from '../runHistory';
import { runScore } from '../../../shared/scoring.js';
import { xpToAdvance } from '../XPManager';
import { DRIFT_SPEED } from '../../systems/PlayerControlSystem';
import { animateBossMirror } from '../../systems/FinaleBoss';
import { type Scene } from 'three';
import { world, type Entity } from '../world';
import { uiState } from '../UIState.svelte';
import { squadSeat } from '../squad';
import { activateOverload, syncLocalOverload } from '../../systems/CombatPlayers';
import { playLevelUp } from '../audio';
import { applyCharacterModel, spawnPlayer } from '../factories';
import { getCharacter } from '../CharacterRegistry';
import {
  canAffordLoadout,
  applyLoadout,
  getLoadout,
  parseLoadout,
  recoverLevelPicks,
  syncWeapons,
  type Loadout,
} from '../loadout';
import { restoreChoices, triggerLevelUp } from '../../systems/UpgradeSystem';
import { showCombo } from '../../systems/combo';
import { MENU_SHIELD } from '../../systems/pilotTimers';
import { recordDamage, recordKill } from '../ProgressManager';
import { getCurrentLevel } from '../LevelData';
import { arenaWalls, constrainPosition, PLAYER_RADIUS } from '../../systems/arenaCollision';
import { emitParty, getEpoch, getLocalConnectionId } from './party';
import type { SnapshotPlayer } from './snapshot';

export const remotePlayers = new Map<string, Entity>();
export type Seat = (typeof uiState.lobby.players)[number];
const round = (v: number) => Math.round(v * 100) / 100;
const clamp = (n: number, range: number) => Math.max(-range, Math.min(range, n));

export function setPlayerPosition(p: Entity, x: number, z: number) {
  if (p.isLocalPlayer) sentPoses.length = 0;
  p.position.set(x, 0.5, z);
  p.transform?.position.copy(p.position);
}

export function dropRemote(id: string) {
  const p = remotePlayers.get(id);
  if (!p) return;
  p.transform?.removeFromParent();
  p.weaponSlots = [];
  syncWeapons(p);
  world.remove(p);
  remotePlayers.delete(id);
  uiState.remotePlayersCount = remotePlayers.size;
}
export function clearPlayers() {
  for (const id of remotePlayers.keys()) dropRemote(id);
  uiState.party = [];
}

export function updateAuthority(hosting: boolean) {
  for (const p of remotePlayers.values()) {
    p.netSeq = p.netBase = 0;
    p.netPacked = undefined;
    p.netAt = undefined;
    p.netGrace = 2;
    if (hosting) syncWeapons(p);
  }
}

export function updateRoster(players: Seat[]) {
  for (const id of remotePlayers.keys()) {
    const seat = players.find((p) => p.connectionId === id);
    if (!seat) {
      dropRemote(id);
      continue;
    }
    const p = remotePlayers.get(id)!;
    p.away = seat.online === false;
    if (p.transform) p.transform.visible = !p.away;
    if (p.away) {
      p.velocity.set(0, 0, 0);
      p.isDiving = false;
      p.isUpgrading = false;
    }
  }
}

export function spawnParty(scene: Scene, players: Seat[]) {
  const me = world.with('isLocalPlayer').first;
  if (!me) return;
  for (let i = 0; i < players.length; i++) {
    const seat = players[i];
    // Everyone computes the same formation regardless of which seat they own.
    const angle = (Math.PI * 2 * i) / players.length;
    const x = Math.cos(angle) * 1.65,
      z = Math.sin(angle) * 1.65;
    const local = seat.connectionId === getLocalConnectionId();
    const p = local ? me : spawnPlayer(scene, false, seat.connectionId, x, z);
    p.connectionId = seat.connectionId;
    p.character = seat.character;
    p.playerName = seat.name;
    setPlayerPosition(p, x, z);
    if (local) continue;
    remotePlayers.set(seat.connectionId, p);
    if (p.transform) applyCharacterModel(p.transform, seat.character);
    applyLoadout(p, {
      weapons: [{ weaponId: getCharacter(seat.character).starterWeaponId, level: 1 }],
      passives: [],
      exploits: [],
      protocol: '',
      ranks: {},
    });
    p.isUpgrading = true;
  }
  uiState.remotePlayersCount = remotePlayers.size;
  updateRoster(players);
  updateAuthority(uiState.isHost);
}

export function isChoosing() {
  return (
    uiState.showUpgrade ||
    uiState.showChestCeremony ||
    uiState.showProtocolChoice ||
    !!uiState.exploitTutorial ||
    uiState.gameState === 'PAUSED'
  );
}

/** Full checkpoints carry one millisecond triplet per loadout slot. A live
 * guest keeps predicting between packets. Only a cold restore rewinds guns. */
function weaponClocks(rows: SnapshotPlayer[], mode: 'capture' | 'restore') {
  for (const gun of world.with('isWeapon', 'weapon', 'ownerId')) {
    const owner = world.get(gun.ownerId!);
    const weapon = gun.weapon!;
    if (!owner?.connectionId || !owner.weaponSlots) continue;
    const row = rows.find((r) => r.c === owner.connectionId);
    const slot = owner.weaponSlots.findIndex((s) => s.weaponId === gun.weaponId);
    if (!row?.build || slot < 0 || slot >= 6) continue;
    const index = slot * 3;
    if (mode === 'capture') {
      const clocks = (row.clocks ??= new Array<number>(owner.weaponSlots.length * 3).fill(0));
      clocks[index] = Math.max(0, Math.round(weapon.cooldownTimer * 1000));
      // No proc takes more than two seconds to arm, even in a long idle run.
      clocks[index + 1] = Math.min(2000, Math.round((weapon.critClock ?? 0) * 1000));
      clocks[index + 2] = Math.min(2000, Math.round((weapon.pierceClock ?? 0) * 1000));
    } else {
      const clocks = row.clocks;
      if (
        !Array.isArray(clocks) ||
        clocks.length !== owner.weaponSlots.length * 3 ||
        !clocks.every((t) => Number.isInteger(t) && t >= 0 && t <= 10000)
      )
        continue;
      weapon.cooldownTimer = clocks[index] / 1000;
      weapon.critClock = clocks[index + 1] / 1000;
      weapon.pierceClock = clocks[index + 2] / 1000;
    }
  }
}

// Carry a changed build on a few successive movement frames. A lost frame
// should not leave a potential host waiting a second for the next checkpoint.
// Only 'build' denotes a complete checkpoint for recovery and delta ACKs.
const published = new WeakMap<
  Entity,
  { spent: number; chest: number; protocol: string; repeats: number }
>();
function captureBuild(p: Entity, row: SnapshotPlayer, full: boolean) {
  const spent = p.spentUpgrades ?? 0;
  const chest = p.lastChest ?? 0;
  const protocol = p.isLocalPlayer ? uiState.activeProtocolId : (p.protocolId ?? '');
  let last = published.get(p);
  if (!last || last.spent !== spent || last.chest !== chest || last.protocol !== protocol) {
    last = { spent, chest, protocol, repeats: 3 };
    published.set(p, last);
  }
  if (full) row.build = getLoadout(p);
  else if (last.repeats > 0) row.equipment = getLoadout(p);
  if (last.repeats > 0) last.repeats--;
}

export function capturePlayers(full: boolean): SnapshotPlayer[] {
  const out: SnapshotPlayer[] = [];
  for (const p of world.with('isPlayer', 'health')) {
    if (!p.connectionId || !p.health) continue;
    const local = p.isLocalPlayer;
    const health = p.health;
    const row: SnapshotPlayer = {
      c: p.connectionId,
      n: p.playerName || 'PLAYER',
      ch: p.character || 'cypher',
      p: [round(p.position.x), round(p.position.z)],
      v: [round(p.velocity.x), round(p.velocity.z)],
      f: p.facingRight ? 1 : 0,
      h: health.current > 0 ? Math.max(0.01, round(health.current)) : 0,
      m: health.max,
      l: p.level ?? 1,
      s: runScore(uiState.gameTime, p.kills ?? 0, uiState.isVictory),
      k: p.kills ?? 0,
      chain: [p.combo ?? 0, p.bestCombo ?? 0, round(p.chainRemaining ?? 0)],
      guard: round(p.menuShield ?? MENU_SHIELD),
      d: health.current <= 0 ? 1 : 0,
      r: Math.min(1, round(p.reviveProgress ?? 0)),
      x: round(p.xp ?? 0),
      xm: p.xpMax ?? xpToAdvance(p.level ?? 1),
      dv: p.isDiving ? 1 : 0,
      cr: local ? uiState.creditsCollected : (p.runCredits ?? 0),
      dmg: Math.round(p.runDamage ?? 0),
      q: round(local ? uiState.overloadCharge : (p.overcharge ?? 0)),
      ult: round(local ? uiState.overloadTimer : (p.ultimateTime ?? 0)),
    };
    if (row.d && p.downedBy) row.downedBy = p.downedBy;
    if (p.xpCarry) row.xCarry = Math.round(p.xpCarry * 1e6) / 1e6;
    if (full || p.creditCarry) row.carry = Math.round((p.creditCarry ?? 0) * 1e6) / 1e6;
    if (p.scavengerEarned) row.healAt = round(p.nextChipHeal ?? 0);
    if (p.aimTarget) row.aim = [round(p.aimTarget.x), round(p.aimTarget.z)];
    if (p.isLocalPlayer ? uiState.insideOverclockZone : p.inOverclock) row.surge = true;
    if (p.ultimateEffect) row.fx = p.ultimateEffect;
    if (p.ultimateEcho) row.echo = true;
    if (p.aftershockTimer && (p.ultimateTime ?? 0) > 0)
      row.pulse = Math.round(1000 * p.aftershockTimer);
    if (p.away) row.away = true;
    if (local ? isChoosing() : p.isUpgrading) row.modal = true;
    if (p.pendingChest) row.cache = p.pendingChest;
    if (full || p.bonusUpgrades || p.rootkitBudget || p.scavengerEarned) {
      row.bonus = p.bonusUpgrades ?? 0;
      row.rootkits = p.rootkitBudget ?? 0;
      if (p.scavengerEarned) row.scavenger = true;
    }
    if (p.terminalId) {
      row.terminal = p.terminalId;
      row.shield = round(p.breachShield ?? 1);
      row.inside = local ? !!uiState.dive : p.breachPhase === 'dive';
    }
    if (full || p.hasBreached) {
      row.breached = !!p.hasBreached;
      const fire = local ? uiState.shrineFireTimer : (p.fireTimer ?? 0);
      const armor = local ? uiState.shrineArmorTimer : (p.armorTimer ?? 0);
      const speed = local ? uiState.shrineSpeedTimer : (p.speedTimer ?? 0);
      if (full || fire > 0 || armor > 0 || speed > 0)
        row.buffs = [round(fire), round(armor), round(speed)];
    }
    if (full || (p.invulnTimer ?? 0) > 0) row.grace = round(Math.max(0, p.invulnTimer ?? 0));
    captureBuild(p, row, full);
    if (full) {
      row.magnet = local ? uiState.magnaPulseTimer : (p.magnetTimer ?? 0);
      row.keys = local ? uiState.skeletonKeys : (p.keysHeld ?? 0);
    }
    out.push(row);
  }
  if (full) weaponClocks(out, 'capture');
  if (uiState.isMultiplayer) updateScoreboard(out);
  return out;
}

function updateScoreboard(players: SnapshotPlayer[]) {
  // Avoid invalidating the Svelte HUD 30 times a second for identical health.
  const previous = uiState.party;
  const same =
    previous.length === players.length &&
    players.every((p, i) => {
      const entry = previous[i];
      return (
        entry.connectionId === p.c &&
        entry.hp === Math.ceil(p.h) &&
        entry.maxHp === p.m &&
        entry.level === p.l &&
        entry.kills === p.k &&
        entry.revivePct === Math.round(p.r * 100) &&
        entry.dead === (p.d === 1) &&
        !!entry.away === (p.away === true) &&
        entry.diving === (p.dv === 1)
      );
    });
  if (same) return;
  uiState.party = players.map((p) => ({
    connectionId: p.c,
    // Freeze the badge with the score. A pilot may leave while their
    // teammates are still reading the results.
    badge: squadSeat(p.c),
    name: p.n,
    hp: Math.ceil(p.h),
    maxHp: p.m,
    level: p.l,
    kills: p.k,
    dead: p.d === 1,
    away: p.away === true,
    revivePct: Math.round(p.r * 100),
    character: p.ch,
    isLocal: p.c === getLocalConnectionId(),
    diving: p.dv === 1,
  }));
}

function acceptBuild(player: Entity, raw: unknown, fromOwner = false) {
  const key = JSON.stringify(raw);
  if (player.loadoutKey === key) return;
  const build = parseLoadout(raw);
  if (!build || (fromOwner && !canAffordLoadout(player, build))) return;
  const gained = (build.heals ?? 0) - (player.healthRecharges ?? 0);
  player.loadoutKey = key;
  applyLoadout(player, build);
  if (fromOwner && gained > 0 && player.health && player.health.current > 0)
    player.health.current = Math.min(player.health.max, player.health.current + 20 * gained);
}

function applyGains(p: Entity, row: SnapshotPlayer, restore: boolean, ended: boolean) {
  const previous = p.level ?? 1;
  const gained = Math.min(100, Math.max(0, row.l - previous));
  const damage = Math.min(1e8, Math.max(0, Number(row.dmg) || 0));
  uiState.kills = row.k;
  if (!restore) {
    const kills = Math.min(8192, row.k - (p.kills ?? 0));
    if (kills > 0) recordKill(kills);
    recordDamage(Math.max(0, damage - (p.runDamage ?? 0)));
  }
  // The wallet travels with the seat. A former host already owns its
  // displayed balance when it starts receiving another pilot's snapshots.
  const credits = Math.min(1e7, Math.max(0, Number(row.cr) || 0));
  p.runCredits = restore ? credits : Math.max(p.runCredits ?? 0, credits);
  uiState.creditsCollected = p.runCredits;
  p.runDamage = damage;
  p.level = row.l;
  if (!restore && !ended && gained > 0) {
    playLevelUp();
    for (let i = 0; i < gained; i++) triggerLevelUp();
  }
}

export function applyPlayers(
  players: SnapshotPlayer[],
  restore = false,
  ended = false,
  pick?: unknown,
) {
  const me = world.with('isLocalPlayer').first;
  if (!me) return;
  let recovered: SnapshotPlayer | undefined;
  for (const row of players) {
    const local = row.c === getLocalConnectionId() || (!uiState.isMultiplayer && row.c === 'local');
    const p = local ? me : remotePlayers.get(row.c);
    if (!p?.health) continue;
    if (typeof row.bonus === 'number') p.bonusUpgrades = row.bonus;
    if (typeof row.rootkits === 'number') p.rootkitBudget = row.rootkits;
    if (row.scavenger === true) p.scavengerEarned = true;
    p.xpCarry =
      typeof row.xCarry === 'number' && row.xCarry >= 0 && row.xCarry < 1 ? row.xCarry : 0;
    p.creditCarry =
      typeof row.carry === 'number' && row.carry >= 0 && row.carry < 1 ? row.carry : 0;
    if (typeof row.healAt === 'number' && Number.isFinite(row.healAt)) p.nextChipHeal = row.healAt;
    const cache = row.cache as Entity['pendingChest'];
    if (
      cache &&
      Number.isSafeInteger(cache.n) &&
      cache.n > (p.lastChest ?? 0) &&
      ['common', 'uncommon', 'rare', 'epic'].includes(cache.rarity)
    )
      p.pendingChest = cache;
    if (typeof row.breached === 'boolean') p.hasBreached = row.breached;
    if (Array.isArray(row.buffs) && row.buffs.length === 3 && row.buffs.every(Number.isFinite)) {
      [p.fireTimer, p.armorTimer, p.speedTimer] = row.buffs.map((value) =>
        Math.max(0, Math.min(45, value)),
      );
      if (local) {
        uiState.shrineFireTimer = p.fireTimer ?? 0;
        uiState.shrineArmorTimer = p.armorTimer ?? 0;
        uiState.shrineSpeedTimer = p.speedTimer ?? 0;
      }
    }
    p.terminalId = typeof row.terminal === 'string' ? row.terminal : undefined;
    p.breachPhase = p.terminalId ? (row.inside ? 'dive' : 'hack') : undefined;
    p.breachShield =
      typeof row.shield === 'number' ? Math.max(0, Math.min(1, row.shield)) : undefined;
    if (local && typeof p.breachShield === 'number') uiState.breachShield = p.breachShield;
    // Includes the local pilot. On promotion the guest owns contact damage
    // immediately and must retain the remainder of a revive or shell save.
    if (typeof row.grace === 'number' && Number.isFinite(row.grace))
      p.invulnTimer = Math.min(10, Math.max(0, row.grace));
    if (!local || restore) {
      const build = row.build ?? row.equipment;
      if (build) acceptBuild(p, build);
      if (restore) setPlayerPosition(p, row.p[0], row.p[1]);
      if (!local) {
        p.netX = row.p[0];
        p.netZ = row.p[1];
        p.netAt = performance.now();
      }
      p.velocity.set(row.v[0], 0, row.v[1]);
      p.facingRight = row.f === 1;
      p.isUpgrading = !local && row.modal === true;
      p.isDiving = !local && row.dv === 1;
      if (typeof row.magnet === 'number') p.magnetTimer = row.magnet;
      if (typeof row.keys === 'number') p.keysHeld = row.keys;
      if (!local) {
        p.inOverclock = row.surge === true;
        if (Array.isArray(row.aim) && Number.isFinite(row.aim[0]) && Number.isFinite(row.aim[1]))
          p.aimTarget?.set(row.aim[0], 0.5, row.aim[1]);
        p.runDamage = Number(row.dmg) || 0;
        p.runCredits = Number(row.cr) || 0;
      } else {
        uiState.skeletonKeys = p.keysHeld ?? 0;
        uiState.magnaPulseTimer = p.magnetTimer ?? 0;
      }
    }
    p.overcharge = Math.min(100, Math.max(0, Number(row.q) || 0));
    p.ultimateTime = Math.min(30, Math.max(0, Number(row.ult) || 0));
    p.ultimateEffect =
      row.fx === 'nuke' || row.fx === 'frenzy' || row.fx === 'heal' || row.fx === 'gold'
        ? row.fx
        : '';
    p.ultimateEcho =
      row.echo === true && p.character === 'flux' && !!p.ultimateEffect && p.ultimateTime > 0;
    p.aftershockTimer =
      typeof row.pulse === 'number' &&
      Number.isInteger(row.pulse) &&
      row.pulse > 0 &&
      row.pulse <= 500
        ? row.pulse / 1000
        : 0;
    if (p.ultimateTime > 0) p.ultimateRequestUntil = 0;
    if (local) {
      applyGains(p, row, restore, ended);
      if (restore && !ended) recovered = row;
      syncLocalOverload(p);
      // Reconcile on the down transition. Later packets confirm the owner's
      // predicted drift, just as they do for normal locomotion.
      if (row.d === 1 && p.health.current > 0) {
        setPlayerPosition(p, row.p[0], row.p[1]);
        p.knockback?.set(0, 0, 0);
      }
    }
    p.downedBy = row.d && isThreat(row.downedBy) ? row.downedBy : undefined;
    p.health.current = row.h;
    p.health.max = row.m;
    p.xp = row.x;
    p.xpMax = row.xm;
    p.kills = row.k;
    if (Array.isArray(row.chain) && row.chain.length === 3 && row.chain.every(Number.isFinite)) {
      p.combo = Math.min(row.k, Math.max(0, Math.floor(row.chain[0])));
      p.bestCombo = Math.min(row.k, Math.max(p.combo, Math.floor(row.chain[1])));
      p.chainRemaining = Math.max(0, Math.min(2, row.chain[2]));
      if (local) showCombo(p, restore || ended);
    }
    if (typeof row.guard === 'number' && Number.isFinite(row.guard)) {
      p.menuShield = Math.min(MENU_SHIELD, Math.max(row.guard, 0));
      if (local) uiState.menuShield = Math.ceil(p.menuShield);
    }
    p.score = row.s;
    p.level = row.l;
    // The previous host already handled this down. A promotion during a
    // rescue must keep its progress and must not repeat the announcement.
    p.downAnnounced = row.d === 1;
    p.reviveProgress = row.r;
    if (local) {
      uiState.health.current = row.h;
      uiState.health.max = row.m;
      uiState.level = row.l;
      uiState.score = row.s;
    }
  }
  if (restore) weaponClocks(players, 'restore');
  if (recovered) {
    // Restore the checkpoint's clocks before adding any newly picked gun.
    if (pick && recovered.build) {
      const build = recoverLevelPicks(me, pick);
      if (build) {
        acceptBuild(me, build);
        if (me.health) {
          uiState.health.current = me.health.current;
          uiState.health.max = me.health.max;
        }
      }
    }
    restoreChoices(recovered.l, me.spentUpgrades ?? 0);
  }
  if (uiState.isMultiplayer) updateScoreboard(players);
}

type Pair = { x: number; z: number };
interface InputFrame {
  seq: number;
  epoch: number;
  position: Pair;
  velocity: Pair;
  aimTarget: Pair;
  input: { x: number; y: number; isShooting: boolean };
  facingRight?: boolean;
  isUpgrading: boolean;
  diving: boolean;
  drifting?: boolean;
  turns?: number[];
  base?: number;
  zip?: 1;
  build?: Loadout;
  activate?: boolean;
}
function pair(p: Pair) {
  return p && Number.isFinite(p.x) && Number.isFinite(p.z);
}
function vector(p: Pair) {
  return { x: round(p.x), z: round(p.z) };
}

// One extra point anchors the straight-line test. The remaining pairs are
// consecutive sent poses immediately before row.seq, oldest first.
const MAX_TURNS = 6;
const sentPoses: number[] = [];
let lastPilot: number | undefined, lastDrift: boolean | undefined;
let lastSeq = 0,
  lastEpoch = 0,
  lastPoseAt = 0;
function rememberTurn(p: Entity, row: InputFrame, now: number) {
  if (row.diving || uiState.breach || p.terminalId || p.isDiving || p.away) {
    sentPoses.length = 0;
    return;
  }
  if (
    lastPilot !== p.id ||
    lastDrift !== row.drifting ||
    lastEpoch !== row.epoch ||
    lastSeq + 1 !== row.seq ||
    now - lastPoseAt > 250
  )
    sentPoses.length = 0;
  lastPilot = p.id;
  lastDrift = row.drifting;
  lastEpoch = row.epoch;
  lastSeq = row.seq;
  lastPoseAt = now;
  const x = Math.round(p.position.x * 100),
    z = Math.round(p.position.z * 100);
  const n = sentPoses.length;
  if (n >= 4 && (sentPoses[n - 2] !== x || sentPoses[n - 1] !== z)) {
    const dx = x - sentPoses[0],
      dz = z - sentPoses[1];
    // Ignore ±0.01 rounding noise on a straight run. Compare squared
    // perpendicular distance with two hundredths, without a square root.
    const tolerance = 4 * (dx * dx + dz * dz);
    for (let i = 2; i < n; i += 2) {
      const cross = dx * (sentPoses[i + 1] - sentPoses[1]) - dz * (sentPoses[i] - sentPoses[0]);
      if (cross * cross > tolerance) {
        row.turns = sentPoses.slice(2);
        break;
      }
    }
  }
  if (n === (MAX_TURNS + 1) * 2) {
    sentPoses.copyWithin(0, 2);
    sentPoses.length -= 2;
  }
  sentPoses.push(x, z);
}

let sentBuild = '',
  echoBuildUntil = 0,
  lastBuildTime = 0;
export function resetInputBuild() {
  sentBuild = '';
  echoBuildUntil = 0;
  lastBuildTime = 0;
  sentPoses.length = 0;
}
export function makeInput(p: Entity, seq: number, now: number): InputFrame {
  const row: InputFrame = {
    seq,
    epoch: getEpoch(),
    position: vector(p.position),
    velocity: vector(p.velocity),
    aimTarget: vector(p.aimTarget ?? p.position),
    input: p.input ?? { x: 0, y: 0, isShooting: false },
    facingRight: p.facingRight,
    isUpgrading: isChoosing(),
    diving: !!uiState.dive,
  };
  if ((p.health?.current ?? 0) <= 0) row.drifting = true;
  rememberTurn(p, row, now);
  if ((p.ultimateRequestUntil ?? 0) > now) row.activate = true;
  const build = getLoadout(p),
    key = JSON.stringify(build);
  if (key !== sentBuild) {
    sentBuild = key;
    echoBuildUntil = now + 200;
  }
  if (now < echoBuildUntil || now - lastBuildTime >= 750) {
    lastBuildTime = now;
    row.build = build;
  }
  return row;
}

// A fast pilot can slide around a rounded corner between two reports. A
// straight chord may clip the pilot's clearance even though both poses are
// legal. Never detour through solid cover. Check every leg at the original
// clearance and charge the full route, with at most eight legs per segment.
function checkedTravel(
  x: number,
  z: number,
  end: Pair,
  splits: number,
  length = Math.hypot(end.x - x, end.z - z),
): number {
  if (!arenaWalls().blocksShot(x, z, end, 0.6)) return length;
  if (!splits || arenaWalls().blocksShot(x, z, end, 0)) return Infinity;
  const via = { x: (x + end.x) / 2, z: (z + end.z) / 2 };
  arenaWalls().resolve(via, PLAYER_RADIUS);
  const first = checkedTravel(x, z, via, splits - 1);
  if (first === Infinity) return Infinity;
  return first + checkedTravel(via.x, via.z, end, splits - 1);
}

// Round a legal wall contact back out to the pilot radius. A pose any
// farther inside cover than wire rounding permits is not a valid waypoint.
function resolveWaypoint(point: Pair) {
  const { x, z } = point;
  arenaWalls().resolve(point, PLAYER_RADIUS);
  return Math.abs(point.x - x) <= 0.01 && Math.abs(point.z - z) <= 0.01;
}

// A missing report can hide a sharp turn whose chord crosses solid cover.
// Recheck only the missing suffix, never a previously consumed position.
function travelViaTurns(
  row: InputFrame,
  previous: number,
  x: number,
  z: number,
  end: Pair,
  budget: number,
) {
  const turns = row.turns;
  if (
    !Array.isArray(turns) ||
    !turns.length ||
    turns.length % 2 ||
    turns.length > MAX_TURNS * 2 ||
    turns.length >= row.seq * 2 ||
    row.position.x !== end.x ||
    row.position.z !== end.z ||
    !resolveWaypoint(end)
  )
    return Infinity;
  const level = getCurrentLevel();
  const first = Math.max(0, turns.length - 2 * (row.seq - previous - 1));
  const via = { x: 0, z: 0 };
  let length = 0;
  for (let i = 0; i < turns.length; i += 2) {
    const a = turns[i],
      b = turns[i + 1];
    if (
      !Number.isInteger(a) ||
      !Number.isInteger(b) ||
      Math.abs(a / 100) > level.mapWidth / 2 - PLAYER_RADIUS ||
      Math.abs(b / 100) > level.mapHeight / 2 - PLAYER_RADIUS
    )
      return Infinity;
    if (i < first) continue;
    via.x = a / 100;
    via.z = b / 100;
    if (!resolveWaypoint(via)) return Infinity;
    length += checkedTravel(x, z, via, 3);
    if (length > budget) return Infinity;
    x = via.x;
    z = via.z;
  }
  return length + checkedTravel(x, z, end, 3);
}

/** Keep ownership of score, XP, HP and weapons here. Only the owner's pose
 * is predicted locally. A small distance budget absorbs jitter and failed packets. */
export function acceptInput(id: string, data: unknown) {
  const p = remotePlayers.get(id);
  const row = data as InputFrame;
  const previous = p?.netSeq ?? 0;
  if (
    !p ||
    p.away ||
    !row ||
    !Number.isSafeInteger(row.seq) ||
    row.seq <= previous ||
    (row.epoch !== undefined && row.epoch !== getEpoch()) ||
    !pair(row.position) ||
    !pair(row.velocity) ||
    !pair(row.aimTarget) ||
    !row.input ||
    !Number.isFinite(row.input.x) ||
    !Number.isFinite(row.input.y)
  )
    return;
  p.netSeq = row.seq;
  p.netPacked = row.zip === 1 || undefined;
  p.netBase =
    typeof row.base === 'number' && Number.isSafeInteger(row.base) && row.base > 0 ? row.base : 0;
  if (row.build) acceptBuild(p, row.build, true);
  p.isUpgrading = row.isUpgrading === true;
  const drifting = (p.health?.current ?? 0) <= 0;
  // Discard in-flight poses from the other side of a down or revive.
  if (drifting !== (row.drifting === true)) return;
  if (!drifting && p.terminalId) {
    p.isDiving = true;
    p.breachPhase = row.diving ? 'dive' : 'hack';
    p.velocity.set(0, 0, 0);
    return;
  }
  const now = performance.now();
  const elapsed = Math.max(0, (now - (p.netAt ?? now)) / 1000);
  const startX = p.netX ?? p.position.x,
    startZ = p.netZ ?? p.position.z;
  const level = getCurrentLevel();
  const pos = {
    x: clamp(row.position.x, level.mapWidth / 2 - PLAYER_RADIUS),
    z: clamp(row.position.z, level.mapHeight / 2 - PLAYER_RADIUS),
  };
  const dx = pos.x - startX,
    dz = pos.z - startZ;
  const direct = Math.hypot(dx, dz);
  const budget = drifting
    ? Math.min(2, (p.netGrace ?? 0.35) + elapsed * (DRIFT_SPEED + 0.35))
    : Math.min(10, (p.netGrace ?? 2) + elapsed * (12 * (p.stats?.moveSpeed ?? 1) + 2));
  p.netAt = now;
  let distance =
    direct > 1 && direct <= budget ? checkedTravel(startX, startZ, pos, 3, direct) : direct;
  if (distance > budget) {
    if (direct <= budget && row.seq > previous + 1)
      distance = travelViaTurns(row, previous, startX, startZ, pos, budget);
    if (distance > budget) {
      if (now - (p.correctionAt ?? -1000) > 400) {
        p.correctionAt = now;
        emitParty('direct-event', {
          targetId: id,
          eventType: 'position-correction',
          data: { x: startX, z: startZ },
        });
      }
      return;
    }
  }
  p.netGrace = budget - distance;
  arenaWalls().resolve(pos, PLAYER_RADIUS);
  p.netX = pos.x;
  p.netZ = pos.z;
  // A fully upgraded Lash can reach 31.76 units/s during Defrag.
  p.velocity.set(clamp(row.velocity.x, 32), 0, clamp(row.velocity.z, 32));
  if (drifting) p.velocity.clampLength(0, DRIFT_SPEED);
  p.aimTarget?.set(clamp(row.aimTarget.x, 120), 0.5, clamp(row.aimTarget.z, 120));
  if (p.input) {
    p.input.x = clamp(row.input.x, 1);
    p.input.y = clamp(row.input.y, 1);
    p.input.isShooting = !drifting && row.input.isShooting === true;
  }
  p.facingRight = row.facingRight === true;
  p.isDiving = false;
  if (!drifting && row.activate === true) activateOverload(p);
}

function ease(p: Entity, dt: number, hosting: boolean, now: number) {
  if (p.away || p.netX === undefined || p.netZ === undefined) return;
  // The host collides at the reported pose. Other guests extrapolate team
  // avatars for up to one tick including latency, never runaway after a stall.
  const lead =
    hosting || p.isBoss || p.isDiving || !p.health || p.health.current <= 0
      ? 0
      : Math.min(
          0.055,
          Math.max(0, (now - (p.netAt ?? now) + Math.max(0, uiState.netRtt) * 0.5) / 1000),
        );
  const dx = p.netX + p.velocity.x * lead - p.position.x;
  const dz = p.netZ + p.velocity.z * lead - p.position.z;
  const t = dx * dx + dz * dz > 25 ? 1 : 1 - Math.exp(-dt * (hosting ? 72 : 32));
  p.position.x += dx * t;
  p.position.z += dz * t;
  // A straight interpolation can enter a pillar between two legal reports.
  // Wall contact also clips extrapolation while a teammate holds forward.
  if (p.isPlayer) constrainPosition(p.position, PLAYER_RADIUS);
  p.transform?.position.copy(p.position);
}
export function HostPlayerSmoothingSystem(dt: number) {
  const now = performance.now();
  for (const p of remotePlayers.values()) ease(p, dt, true, now);
}
export function NetSmoothingSystem(dt: number) {
  const now = performance.now();
  for (const p of remotePlayers.values()) ease(p, dt, false, now);
  const boss = world.with('isBoss').first;
  if (boss) {
    ease(boss, dt, false, now);
    animateBossMirror(boss, dt);
  }
}
