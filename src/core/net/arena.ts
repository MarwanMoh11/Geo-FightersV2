import { aimingSalvo } from '../../systems/salvo';
import { sameLaunch } from './launch';
import { applyFields, captureFields } from '../../systems/weaponFields';
import { EffectReader, EffectWriter, RETIRED_OWNER, clearEffects } from './enemyEffects';
import { detachTransform } from '../detach';
import { captureUplink, applyUplink } from '../../systems/UplinkSystem';
import { captureMapEvents, applyMapEvents, type MapEvents } from '../../systems/MapEventSystem';
/** Host snapshots and entity lifetime on a guest. Network ids live outside the ECS. */
import { Vector3, type Scene } from 'three';
import { world, type Entity } from '../world';
import { uiState } from '../UIState.svelte';
import { spawnEnemy, spawnEnemyProjectile, spawnXP } from '../factories';
import type { EnemyType } from '../enemyTypes';
import { getBufferedXP, resetXPBuffer, bankXP } from '../XPManager';
import {
  getChestCooldown,
  getGameTime,
  resetGameTime,
  animateChest,
  spawnChest,
} from '../../systems/ChestSystem';
import {
  adoptBoss,
  relinquishBoss,
  removeClientBoss,
  spawnClientBoss,
  syncBossVisuals,
  triggerShockwave,
} from '../../systems/FinaleBoss';
import {
  captureAnomalyTimers,
  createAnomalyZone,
  mirrorVault,
  restoreAnomalyTimers,
} from '../../systems/AnomalySystem';
import { resumeTimeline } from '../../systems/TimelineSpawner';
import { removePickupMesh } from '../../systems/PickupSystem';
import { invalidateCrates } from '../../systems/DestructibleSystem';
import { spawnClientDeathFx, playLocalXpPickup } from '../../systems/ClientCombatFxSystem';
import { netApplyNodeStates, netCollectNodeStates } from '../../systems/BreachSystem';
import type {
  HostSnapshot,
  SnapshotBoss,
  SnapshotEnemy,
  SnapshotFixture,
  SnapshotPlayer,
  SnapshotProjectile,
} from './snapshot';

type Mirror = Map<number, Entity>;
const enemies: Mirror = new Map(),
  shards: Mirror = new Map(),
  shots: Mirror = new Map(),
  chests: Mirror = new Map(),
  pickups: Mirror = new Map(),
  fixtures: Mirror = new Map();
const tables = [enemies, shards, shots, chests, pickups, fixtures];
let ids = new WeakMap<Entity, number>();
let highId = 0;
const seen = new Set<number>();
let lastTimers: ReturnType<typeof captureAnomalyTimers> | undefined;
let bank = 0;
// Prediction can advance a displayed pose between updates. On promotion the
// simulation must start from the last authoritative state instead.
let latest: ArenaSnapshot | undefined;
const localSeats = new Map<string, number>();

export function resetArenaNetwork() {
  for (const table of tables) table.clear();
  ids = new WeakMap();
  highId = bank = 0;
  lastTimers = latest = undefined;
  seen.clear();
  localSeats.clear();
}

/** A promoted guest preserves every existing wire id. New entities need no relation
 * to local ECS ids (which include particles unique to each machine). */
function wireId(e: Entity) {
  let value = ids.get(e);
  if (value === undefined) {
    value = ++highId;
    ids.set(e, value);
  }
  return value;
}
function remember(table: Mirror, id: number, e: Entity) {
  table.set(id, e);
  ids.set(e, id);
  highId = Math.max(highId, id);
  return e;
}
function find(table: Mirror, id: number) {
  seen.add(id);
  const item = table.get(id);
  if (item?.id !== undefined && world.get(item.id) === item) return item;
  table.delete(id);
}
function sweep(table: Mirror, scene: Scene, me?: Entity) {
  let budget = 6;
  for (const [id, e] of table) {
    if (seen.has(id)) continue;
    table.delete(id);
    if (e.id === undefined || world.get(e.id) !== e) continue;
    if (me && budget > 0 && table === enemies && me.position.distanceToSquared(e.position) < 676) {
      spawnClientDeathFx(e.position, e.baseColor ?? 0xff0055, scene);
      budget--;
    } else if (me && table === shards && me.position.distanceToSquared(e.position) < 9)
      playLocalXpPickup();
    if (e.isPickup) removePickupMesh(e.id);
    if (e.isDestructible) invalidateCrates();
    detachTransform(e);
    world.remove(e);
  }
  seen.clear();
}

/** A guest may reach expiry before the final in-flight snapshot arrives.
 * Predict briefly through jitter, then hold the same entity until the host
 * removes it. Otherwise that last snapshot can recreate an entire volley. */
function predictLifetime(e: Entity, lead = 0) {
  if (e.maxLife !== undefined && e.lifeTimer !== undefined)
    e.predictionLeft = Math.max(0, Math.min(0.125, e.maxLife - e.lifeTimer) - lead);
}

/** Demotion can happen when the old host backgrounds their phone. Seed the
 * mirror tables from their simulation so the incoming frame replaces it cleanly. */
export function relinquishArena() {
  latest = undefined;
  lastTimers = captureAnomalyTimers();
  bank = getBufferedXP();
  relinquishBoss();
  for (const table of tables) table.clear();
  for (const e of world.with('position')) {
    if (e.isICE || e.isBoss) continue;
    const table = e.isEnemy
      ? enemies
      : e.isXP
        ? shards
        : e.isEnemyProjectile
          ? shots
          : e.isChest
            ? chests
            : e.isPickup
              ? pickups
              : e.isAnomaly || e.isDestructible || e.isBossShockwave
                ? fixtures
                : undefined;
    if (table === shots || table === fixtures) predictLifetime(e);
    // A just-spawned entity may never have reached a peer. Use a local-only
    // negative key so it cannot collide with an actual snapshot id.
    table?.set(ids.get(e) ?? -e.id!, e);
  }
}

export function adoptArena() {
  const time = latest?.gameTime ?? uiState.gameTime;
  resetGameTime(time, latest?.chestCooldown);
  resumeTimeline(time);
  if (latest) {
    applyFields(latest.fields, latest.players);
    const effects = latest.enemyEffects
      ? new EffectReader(latest.enemyEffects, latest.players, latest.enemies.length)
      : undefined;
    for (let i = 0; i < latest.enemies.length; i++) {
      const row = latest.enemies[i];
      const e = enemies.get(row.i);
      if (e) restoreEnemy(e, row, latest, true);
      if (!effects?.apply(i, e) && e) clearEffects(e);
    }
    for (const row of latest.ep) {
      const shot = shots.get(row.i);
      if (shot) restoreShot(shot, row, true);
    }
    for (const row of latest.fixtures ?? []) {
      const fixture = fixtures.get(row.i);
      if (fixture && row.age !== undefined) fixture.lifeTimer = row.age;
    }
    const current = world.with('isBoss').first;
    if (current && latest.boss) restoreBoss(current, latest.boss, time, true);
    latest = undefined;
  }
  adoptBoss();
  if (lastTimers) restoreAnomalyTimers(lastTimers);
  resetXPBuffer();
  bankXP(bank);
  for (const table of tables) {
    for (const e of table.values()) {
      e.netX = e.netZ = undefined;
      e.fxKickX = e.fxKickZ = 0;
      if (e.predictionLeft !== undefined) e.predictionLeft = undefined;
    }
    table.clear();
  }
  // The boss is the only mirrored enemy outside the tables.
  const boss = world.with('isBoss').first;
  if (boss) boss.netX = boss.netZ = undefined;
}

const dash = ['idle', 'windup', 'dash', 'recover'] as const;
const dashBits = { idle: 0, windup: 8, dash: 16, recover: 24 };
function encodeAbility(e: Entity) {
  // The factory knows the ability kind from the enemy type.
  return (
    (e.winding ? 64 : 0) |
    (e.noSplit ? 32 : 0) |
    (e.isVault ? 1 : 0) |
    ((e.telegraph ?? 0) > 0 ? 2 : 0) |
    (e.phased ? 4 : 0) |
    dashBits[e.dashState ?? 'idle']
  );
}

export interface ArenaSnapshot extends HostSnapshot {
  epoch?: number;
  nodes?: ReturnType<typeof netCollectNodeStates>;
  timers?: ReturnType<typeof captureAnomalyTimers>;
  events?: MapEvents;
  slow?: number;
  uplink?: ReturnType<typeof captureUplink>;
  bank?: number;
  fields?: ReturnType<typeof captureFields>;
}
const rounded = (e: Entity) => [
  Math.round(e.position.x * 100) / 100,
  Math.round(e.position.z * 100) / 100,
];
// Zero means an inactive countdown. A positive fraction of the last tick
// still needs to discharge exactly once after an authority transfer.
const seconds = (t = 0) => (t > 0 ? Math.max(1, Math.round(t * 1000)) / 1000 : 0);
const velocityComponent = (v: number) =>
  Math.max(-32767, Math.min(32767, Math.round(v * 100))) / 100;
const velocity = (e: Entity) => [velocityComponent(e.velocity.x), velocityComponent(e.velocity.z)];

const countdown = (t = 0) => (t > 0 ? seconds(t) : undefined);

function captureEnemy(e: Entity, players: SnapshotPlayer[], full: boolean): SnapshotEnemy {
  // Checkpoints carry every velocity. Between them only directed attacks
  // and impulses need a vector in addition to the normal yaw and march speed.
  const moving =
    full ||
    e.dashState === 'dash' ||
    e.enemyType === 'spitter' ||
    e.phased ||
    (e.stunTimer ?? 0) > 0;
  const confused = countdown(e.confusedTimer);
  let by: number | undefined;
  if (confused && e.confusedBy) {
    by = -1;
    for (let i = 0; i < players.length; i++) {
      if (players[i].c === e.confusedBy) {
        by = i;
        break;
      }
    }
  }
  // Keep one object layout across the horde. Adding optional fields in
  // different orders more than doubles the cost of reading them in the codec.
  return {
    i: wireId(e),
    t: e.enemyType!,
    p: rounded(e),
    h: e.health!.current,
    m: e.health!.max,
    sp: e.moveSpeed,
    f: e.facingRight ? 1 : 0,
    fl: (e.hitFlashTimer ?? 0) > 0 ? 1 : 0,
    s: encodeAbility(e),
    a: e.rotationY,
    wp: e.wavePower,
    size: e.size,
    value: e.xpValue,
    arc: e.shieldArc,
    v: moving ? velocity(e) : undefined,
    spawn: countdown(e.spawnAnimTimer),
    ability: countdown(e.abilityTimer),
    tel: countdown(e.telegraph),
    stun: countdown(e.stunTimer),
    contact: countdown(e.contactCooldown),
    lob: countdown(e.lobbing),
    shield: e.shieldHp,
    absorb: e.absorbHp,
    shieldTime: countdown(e.shieldTimer),
    confused,
    by,
  };
}

function restoreEnemy(e: Entity, d: SnapshotEnemy, state: ArenaSnapshot, snap: boolean) {
  e.netX = d.p[0];
  e.netZ = d.p[1];
  if (e.health) {
    e.health.current = d.h;
    e.health.max = d.m ?? Math.max(e.health.max, d.h);
  }
  e.moveSpeed = d.sp ?? e.moveSpeed;
  e.rotationY = d.a ?? e.rotationY;
  e.wavePower = d.wp ?? 1;
  e.size = d.size ?? e.size;
  e.spawnAnimTimer = d.spawn ?? 0;
  e.facingRight = d.f === 1;
  e.hitFlashTimer = d.fl ? 0.1 : 0;
  e.isVault = !!(d.s & 1);
  e.xpValue = d.value ?? (e.isVault ? 50 : e.xpValue);
  if (e.abilityKind === 'dash') e.dashState = dash[(d.s >> 3) & 3];
  e.phased = !!(d.s & 4);
  // Original JSON frames stored the ability kind in the high three bits.
  // In the current build the type already defines it, freeing two bits.
  const legacy = state.epoch === undefined && d.m === undefined;
  e.noSplit = !legacy && !!(d.s & 32);
  e.winding = legacy
    ? !!(d.s & 2) && (e.abilityKind === 'ranged' || e.abilityKind === 'trash')
    : !!(d.s & 64);
  if (e.abilityKind) e.abilityTimer = d.ability ?? 0;
  e.telegraph = d.tel ?? (legacy && d.s & 2 ? 0.45 : 0);
  e.lobbing = d.lob ?? 0;
  e.contactCooldown = d.contact ?? 0;
  e.stunTimer = d.stun ?? 0;
  e.confusedTimer = d.confused ?? 0;
  e.confusedBy = d.by === undefined ? undefined : (state.players[d.by]?.c ?? RETIRED_OWNER);
  e.shieldArc = d.arc ?? e.shieldArc;
  e.shieldHp = d.shield;
  e.shieldTimer = d.shieldTime;
  e.absorbHp = d.absorb;
  // Hold the exact firing origin for all seats. A predicted hit from before
  // the windup must not keep pushing a guest's warning sideways.
  if (snap || e.isVault || aimingSalvo(e)) {
    e.position.set(d.p[0], 0.5, d.p[1]);
    if (e.fxKickX || e.fxKickZ) e.fxKickX = e.fxKickZ = 0;
  }
  if (d.v) e.velocity.set(d.v[0], 0, d.v[1]);
  else if (snap && d.a !== undefined && d.sp !== undefined) {
    e.velocity.set(Math.sin(d.a) * d.sp, 0, Math.cos(d.a) * d.sp);
  }
}

function restoreShot(e: Entity, d: SnapshotProjectile, snap: boolean) {
  const dx = d.p[0] - e.position.x,
    dz = d.p[1] - e.position.z;
  const reset = snap || dx * dx + dz * dz > 0.16;
  if (reset) e.position.set(d.p[0], 0.5, d.p[1]);
  e.velocity.set(d.v[0], 0, d.v[1]);
  if (d.age !== undefined) e.lifeTimer = d.age;
  e.maxLife = d.life ?? 2.5;
  e.damage = d.damage ?? (d.k === 0xff44aa ? 7 : 12);
  // Keep small visual corrections smooth without granting another full
  // prediction window to a bolt already ahead of its confirmed position.
  const speedSq = e.velocity.lengthSq();
  return reset || !speedSq ? 0 : Math.max(0, -(dx * d.v[0] + dz * d.v[1]) / speedSq);
}

function restoreBoss(e: Entity, d: SnapshotBoss, gameTime: number, snap: boolean) {
  e.netX = d.p[0];
  e.netZ = d.p[1];
  if (snap) e.position.set(d.p[0], 0.5, d.p[1]);
  if (e.health) {
    e.health.current = d.h;
    e.health.max = d.m;
  }
  if (d.v) e.velocity.set(d.v[0], 0, d.v[1]);
  e.rotationY = d.a ?? 0;
  e.chargeTimer = d.charge ?? 0;
  e.barrageTimer = d.barrage ?? 0;
  e.shockwaveTimer = d.wave ?? 0;
  e.spawnTimer = d.spawn ?? 0;
  e.contactCooldown = d.contact ?? 0;
  // RenderSystem restores the original materials on a negative expiry tick.
  e.hitFlashTimer = d.flash || (e.hitFlashTimer ? -1 : 0);
  syncBossVisuals(e, gameTime);
}

export function captureArena(
  seq: number,
  epoch: number,
  players: SnapshotPlayer[],
  full: boolean,
): ArenaSnapshot {
  const boss = world.with('isBoss').first;
  const objects: SnapshotFixture[] = [];
  const health = boss?.health;
  const state: ArenaSnapshot = {
    seq,
    epoch,
    players,
    enemies: [],
    xp: [],
    ep: [],
    pickups: [],
    chests: [],
    fixtures: objects,
    boss:
      boss && health
        ? {
            p: rounded(boss),
            h: health.current,
            m: health.max,
            a: boss.rotationY ?? boss.transform?.rotation.y ?? 0,
            v: [boss.velocity.x, boss.velocity.z],
            charge: seconds(boss.chargeTimer),
            barrage: seconds(boss.barrageTimer),
            wave: seconds(boss.shockwaveTimer),
            spawn: seconds(boss.spawnTimer),
            contact: seconds(boss.contactCooldown),
            flash: seconds(boss.hitFlashTimer),
          }
        : null,
    gameTime: getGameTime(),
    chestCooldown: seconds(getChestCooldown()) || undefined,
    launch: uiState.launch ?? undefined,
    bossHealth: { active: !!health, current: health?.current ?? 0, max: health?.max ?? 1 },
    events: captureMapEvents(),
    slow: uiState.relaySlowTimer > 0 ? seconds(uiState.relaySlowTimer) : undefined,
    uplink: captureUplink(),
    fields: captureFields(players),
    timers: captureAnomalyTimers(),
    bank: getBufferedXP(),
  };
  if (full) state.nodes = netCollectNodeStates();
  let effects: EffectWriter | undefined;
  for (const e of world.with('isEnemy')) {
    if (e.isBoss || e.isICE || !e.enemyType || !e.health) continue;
    if (e.chill || e.leakMark || e.iceMark || e.jamMark)
      (effects ??= new EffectWriter()).add(state.enemies.length, e, players);
    state.enemies.push(captureEnemy(e, players, full));
  }
  if (effects?.data) state.enemyEffects = effects.data;
  for (const x of world.with('isXP'))
    state.xp.push({ i: wireId(x), p: rounded(x), v: x.xpValue ?? 5 });
  for (const b of world.with('isEnemyProjectile'))
    state.ep.push({
      i: wireId(b),
      p: rounded(b),
      v: velocity(b),
      k: b.color ?? 0xff3333,
      age: seconds(b.lifeTimer),
      damage: b.damage,
      life: b.maxLife === 2.5 ? undefined : b.maxLife,
    });
  for (const c of world.with('isChest'))
    state.chests.push({ i: wireId(c), p: rounded(c), r: c.chestRarity ?? 'common' });
  for (const p of world.with('isPickup'))
    state.pickups.push({ i: wireId(p), p: rounded(p), t: p.pickupType ?? 'medkit' });
  for (const z of world.with('isAnomaly'))
    objects.push({
      i: wireId(z),
      p: rounded(z),
      t: z.anomalyType ?? 'overclock',
      age: seconds(z.lifeTimer),
    });
  for (const w of world.with('isBossShockwave')) {
    const hits: string[] = [];
    for (const id of w.hitList ?? []) {
      const seat = world.get(id)?.connectionId;
      if (seat) hits.push(seat);
    }
    objects.push({ i: wireId(w), p: rounded(w), t: 'wave', age: seconds(w.lifeTimer), hits });
  }
  for (const c of world.with('isDestructible'))
    objects.push({ i: wireId(c), p: rounded(c), t: 'crate', s: c.size, a: c.rotationY });
  return state;
}

export function applyArena(state: ArenaSnapshot, scene: Scene, quiet: boolean) {
  latest = state;
  const me = quiet ? undefined : world.with('isLocalPlayer').first;
  seen.clear();
  const effects = state.enemyEffects
    ? new EffectReader(state.enemyEffects, state.players, state.enemies.length)
    : undefined;
  let vault: Entity | null = null;
  for (let i = 0; i < state.enemies.length; i++) {
    const d = state.enemies[i];
    const current = find(enemies, d.i);
    const e =
      current ??
      remember(enemies, d.i, spawnEnemy(scene, d.p[0], d.p[1], d.t as EnemyType, 1, 1, true));
    restoreEnemy(e, d, state, quiet || !current);
    if (e.isVault) vault = e;
    if (!effects?.apply(i, e)) clearEffects(e);
  }
  sweep(enemies, scene, me);
  mirrorVault(vault, state.timers?.vaultExpiry ?? 0);
  for (const d of state.xp) {
    let e = find(shards, d.i);
    if (!e) {
      e = spawnXP(scene, d.p[0], d.p[1], d.v, true);
      if (!e) continue;
      remember(shards, d.i, e);
    }
    e.position.set(d.p[0], 0.5, d.p[1]);
  }
  sweep(shards, scene, me);
  for (const d of state.ep) {
    let e = find(shots, d.i);
    if (!e) {
      e = spawnEnemyProjectile(
        scene,
        d.p[0],
        d.p[1],
        d.v[0],
        d.v[1],
        d.k === 0xff44aa ? 7 : 12,
        d.k,
      );
      if (!e) continue;
      remember(shots, d.i, e);
    }
    const lead = restoreShot(e, d, quiet);
    predictLifetime(e, lead);
  }
  sweep(shots, scene);
  const previous = world.with('isBoss').first;
  if (state.boss) {
    const { p, h, m } = state.boss;
    const boss = previous ?? spawnClientBoss(scene, p[0], p[1], h, m);
    restoreBoss(boss, state.boss, state.gameTime, quiet || !previous);
  } else if (previous) removeClientBoss(scene, previous);
  for (const d of state.chests) {
    const e =
      find(chests, d.i) ??
      remember(chests, d.i, spawnChest(scene, d.p[0], d.p[1], d.r as Entity['chestRarity']));
    e.position.set(d.p[0], 0.5, d.p[1]);
    animateChest(e, state.gameTime);
  }
  sweep(chests, scene);
  for (const d of state.pickups) {
    if (!find(pickups, d.i))
      remember(
        pickups,
        d.i,
        world.add({
          isPickup: true,
          position: new Vector3(d.p[0], 0.9, d.p[1]),
          velocity: new Vector3(),
          pickupType: d.t,
        }),
      );
  }
  sweep(pickups, scene);
  if (Array.isArray(state.fixtures)) {
    localSeats.clear();
    if (state.fixtures.some((f) => f.t === 'wave')) {
      for (const player of world.with('isPlayer')) {
        if (player.connectionId && player.id !== undefined)
          localSeats.set(player.connectionId, player.id);
      }
    }
    for (const d of state.fixtures) {
      if (
        !d ||
        !Array.isArray(d.p) ||
        !Number.isFinite(d.p[0]) ||
        !Number.isFinite(d.p[1]) ||
        !Number.isSafeInteger(d.i)
      )
        continue;
      let e = find(fixtures, d.i);
      if (!e) {
        if (d.t === 'crate') {
          e = world.add({
            isDestructible: true,
            position: new Vector3(d.p[0], 0, d.p[1]),
            velocity: new Vector3(),
            size: d.s,
            rotationY: d.a,
          });
          invalidateCrates();
        } else if (d.t === 'wave') {
          e = triggerShockwave(
            scene,
            new Vector3(d.p[0], 0.1, d.p[1]),
            quiet || (d.age ?? 0) > 0.25,
          );
        } else if (d.t === 'overclock' || d.t === 'defrag' || d.t === 'leak') {
          e = createAnomalyZone(scene, d.t, d.p[0], d.p[1]);
        } else continue;
        remember(fixtures, d.i, e);
      }
      if (typeof d.age === 'number') e.lifeTimer = d.age;
      predictLifetime(e);
      if (d.t === 'wave' && d.hits) {
        const hits = (e.hitList ??= []);
        hits.length = 0;
        for (const seat of d.hits) {
          const id = localSeats.get(seat);
          if (id !== undefined) hits.push(id);
        }
      }
    }
    sweep(fixtures, scene);
  }
  if (Array.isArray(state.nodes)) netApplyNodeStates(state.nodes);
  uiState.relaySlowTimer =
    typeof state.slow === 'number' && Number.isFinite(state.slow)
      ? Math.min(12, Math.max(0, state.slow))
      : 0;
  if (state.events) applyMapEvents(state.events, scene, state.gameTime, quiet);
  applyUplink(state.uplink, scene, state.gameTime, quiet);
  applyFields(state.fields, state.players);
  if (state.timers) lastTimers = state.timers;
  if (typeof state.bank === 'number' && Number.isFinite(state.bank) && state.bank >= 0)
    bank = state.bank;
  uiState.gameTime = state.gameTime;
  if (!sameLaunch(uiState.launch, state.launch ?? null)) uiState.launch = state.launch ?? null;
  uiState.bossHealth = state.boss
    ? { active: true, current: state.boss.h, max: state.boss.m }
    : { ...state.bossHealth, active: false };
}
