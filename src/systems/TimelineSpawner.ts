/** Host-owned wave quotas, scripted formations and endless encounters. */
import type { Scene } from 'three';
import { DEBUG, MAX_MODE } from '../core/debug';
import { world, type Entity } from '../core/world';
import { spawnEnemy } from '../core/factories';
import { EnemyType } from '../core/enemyTypes';
import {
  getWave,
  pickFromPool,
  STAGE_1_SWARMS,
  STAGE_1_ELITES,
  ENDLESS_GROWTH,
  ENDLESS_SWARM,
  ENDLESS_ELITES,
  type SwarmEvent,
} from '../core/SpawnTimeline';
import { collideAABB, getBlockingObstacles, getCurrentLevel } from '../core/LevelData';
import { getViewExtents } from './CameraSystem';
import { BOSS_SPAWN_TIME, LEVEL_DURATION } from './ChestSystem';
import { uiState, announce } from '../core/UIState.svelte.ts';
import { partySpawnMultiplier } from '../core/difficulty';
import { corruptionDensity } from '../core/corruption';

const MAX_ENEMIES = 2500;
const MAX_FORMATION_ENEMIES = MAX_ENEMIES + 150;
const MAX_FILL_PER_TICK = 120;
const SPAWN_MARGIN = 4;
const MIN_DISTANCE_SQ = 10 * 10;
const EPSILON = 1e-8;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const players: Entity[] = [];
const push = { x: 0, z: 0 };
type Point = { x: number; z: number };

function arenaCount() {
  return world.count('isEnemy') - world.count('isICE');
}

/** Boss reinforcements share the regular horde budget. */
export function reinforcementRoom() {
  return Math.max(0, MAX_ENEMIES - arenaCount());
}

function formationRoom() {
  // The main loop spawns the finale after its coincident 8:00 ring.
  const waitingForBoss =
    gameTime + EPSILON >= BOSS_SPAWN_TIME && gameTime < LEVEL_DURATION && !world.count('isBoss');
  return MAX_FORMATION_ENEMIES - arenaCount() - (waitingForBoss ? 1 : 0);
}

function spawnArea() {
  const level = getCurrentLevel();
  const { halfX, halfZ } = getViewExtents();
  const limitX = level.mapWidth / 2 - 2;
  const limitZ = level.mapHeight / 2 - 2;
  return {
    limitX,
    limitZ,
    // Allow the camera's two-unit lead without popping in at a diagonal.
    edgeX: Math.min(halfX + 2, limitX),
    edgeZ: Math.min(halfZ + 2, limitZ),
    rx: Math.min(halfX + SPAWN_MARGIN, limitX),
    rz: Math.min(halfZ + SPAWN_MARGIN, limitZ),
    obstacles: getBlockingObstacles(),
  };
}
type Area = ReturnType<typeof spawnArea>;

function clear(
  x: number,
  z: number,
  area: Area,
  party: readonly Entity[],
  radius = 0.5,
  hidden = false,
) {
  if (Math.abs(x) > area.limitX || Math.abs(z) > area.limitZ) return false;
  for (const p of party) {
    const dx = x - p.position.x,
      dz = z - p.position.z;
    if (dx * dx + dz * dz < MIN_DISTANCE_SQ) return false;
    if (
      hidden &&
      Math.abs(dx) + EPSILON < area.edgeX + radius &&
      Math.abs(dz) + EPSILON < area.edgeZ + radius
    )
      return false;
  }
  for (const o of area.obstacles) {
    if (collideAABB(x, z, radius, o, push)) return false;
  }
  return true;
}

/** Rotate obstructed angles back into playable space. Clamping each component
 * pinned entire swarms onto a single corner, often on top of a pilot. */
function ringPoint(
  px: number,
  pz: number,
  angle: number,
  area: Area,
  party: readonly Entity[],
  radius = 0.5,
  hidden = false,
) {
  const margin = hidden ? radius : 0;
  for (let attempt = 0; attempt < (hidden ? 36 : 24); attempt++, angle += GOLDEN_ANGLE) {
    const dx = Math.cos(angle) * area.rx;
    const dz = Math.sin(angle) * area.rz;
    // Keep the preferred arc wherever it already clears the view. Extend
    // just the diagonals to the first edge of the visible rectangle.
    const edge = Math.min(
      (area.edgeX + margin) / Math.abs(dx),
      (area.edgeZ + margin) / Math.abs(dz),
    );
    const scale = Math.max(edge, attempt < 12 ? 1 : attempt < 24 ? 1.35 : 1.85);
    const x = px + dx * scale;
    const z = pz + dz * scale;
    if (
      (x - px) ** 2 + (z - pz) ** 2 >= MIN_DISTANCE_SQ &&
      clear(x, z, area, party, radius, hidden)
    )
      return { x, z };
  }
  // Never place a contact hit on a player when the whole perimeter is blocked.
  return undefined;
}

/** Keep reinforcements outside the party's view. If an unusually spread-out
 * party covers the whole map, the mandatory boss still gets a safe entrance. */
export function finaleEntrance(
  anchor: Point,
  party: readonly Entity[],
  radius: number,
  heading?: number,
) {
  const area = spawnArea();
  const angle =
    heading === undefined ? Math.random() * Math.PI * 2 : heading + (Math.random() - 0.5) * 1.3;
  const p = ringPoint(anchor.x, anchor.z, angle, area, party, radius, true);
  if (p || heading !== undefined) return p;
  // A cornered pilot can be boxed in by teammates' cameras. Approach a
  // different pilot before considering a visible entrance. This runs only
  // for the single mandatory boss, never for a horde or a reinforcement.
  for (const pilot of party) {
    const { x, z } = pilot.position;
    if (x === anchor.x && z === anchor.z) continue;
    const site = ringPoint(x, z, angle, area, party, radius, true);
    if (site) return site;
  }
  return ringPoint(anchor.x, anchor.z, angle, area, party, radius);
}

export function edgeSpawnPos(
  px: number,
  pz: number,
  biasX = 0,
  biasZ = 0,
  area = spawnArea(),
  party: readonly Entity[] = [],
): Point | undefined {
  // Bias 55% of the approach arc into the player's heading.
  const angle =
    biasX * biasX + biasZ * biasZ > 0.05 ** 2 && Math.random() < 0.55
      ? Math.atan2(biasZ, biasX) + (Math.random() - 0.5) * Math.PI * 0.78
      : Math.random() * Math.PI * 2;
  return ringPoint(px, pz, angle, area, party);
}

let gameTime = 0;
let tickTimer = 0;
let minAlive = 0;
let swarmIdx = 0;
let eliteIdx = 0;
let endlessSwarms = 0;
let endlessElites = 0;

function elapsedEvents(t: number, schedule: { first: number; interval: number }) {
  return t < schedule.first ? 0 : Math.floor((t - schedule.first) / schedule.interval) + 1;
}

/** Continue a shared run without replaying past formations or resetting the elite rotation. */
export function resumeTimeline(t: number) {
  players.length = 0;
  gameTime = Math.max(0, t);
  const now = gameTime + EPSILON;
  minAlive = getWave(now).minAlive;
  tickTimer = swarmIdx = eliteIdx = 0;
  while (swarmIdx < STAGE_1_SWARMS.length && STAGE_1_SWARMS[swarmIdx].at <= now) swarmIdx++;
  while (eliteIdx < STAGE_1_ELITES.length && STAGE_1_ELITES[eliteIdx].at <= now) eliteIdx++;
  endlessSwarms = elapsedEvents(now, ENDLESS_SWARM);
  endlessElites = elapsedEvents(now, ENDLESS_ELITES);
}

export function resetTimelineSpawner() {
  resumeTimeline(0);
}

export function TimelineSpawnerSystem(dt: number, scene: Scene) {
  gameTime += dt;
  tickTimer -= dt;
  const now = gameTime + EPSILON;
  const endless = uiState.endlessMode && now > LEVEL_DURATION;
  const swarms = endless ? elapsedEvents(now, ENDLESS_SWARM) : 0;
  const elites = endless ? elapsedEvents(now, ENDLESS_ELITES) : 0;
  const maxMode = MAX_MODE && !uiState.isMultiplayer;
  const scripted =
    !maxMode &&
    ((swarmIdx < STAGE_1_SWARMS.length && STAGE_1_SWARMS[swarmIdx].at <= now) ||
      (eliteIdx < STAGE_1_ELITES.length && STAGE_1_ELITES[eliteIdx].at <= now) ||
      swarms > endlessSwarms ||
      elites > endlessElites);
  if (tickTimer > EPSILON && !scripted) return;

  players.length = 0;
  let totalCurse = 0;
  for (const p of world.with('isPlayer', 'health')) {
    if (p.away || !p.health || p.health.current <= 0) continue;
    players.push(p);
    totalCurse += p.stats?.curse ?? 1;
  }
  if (!players.length) {
    // The match clock continues while every seat is disconnected.
    if (scripted) resumeTimeline(gameTime);
    return;
  }

  const wave = getWave(now);
  const pressure =
    corruptionDensity(uiState.corruption) *
    (totalCurse / players.length) *
    partySpawnMultiplier(players.length);
  const extraMin = endless ? Math.max(0, (gameTime - LEVEL_DURATION) / 60) : 0;
  const growth = (1 + ENDLESS_GROWTH.hpMultPerMinute) ** extraMin;
  const hp = maxMode ? 15 : wave.hpMult * growth;
  const damage = maxMode ? 15 : wave.dmgMult * growth;
  const speed = maxMode
    ? 1
    : Math.min(ENDLESS_GROWTH.speedCap, wave.speedMult + extraMin * ENDLESS_GROWTH.speedPerMinute);
  const quota = Math.min(
    ENDLESS_GROWTH.minAliveCap,
    wave.minAlive + extraMin * ENDLESS_GROWTH.minAlivePerMinute,
  );
  minAlive = maxMode ? MAX_ENEMIES - 10 : Math.min(MAX_ENEMIES - 20, Math.round(quota * pressure));

  const start = Math.floor(Math.random() * players.length);
  const area = spawnArea();
  if (scripted) {
    const anchor = players[start].position;
    // Give chest bearers and minibosses priority when a ring fills the budget.
    let message: string | undefined;
    while (eliteIdx < STAGE_1_ELITES.length && STAGE_1_ELITES[eliteIdx].at <= now) {
      const e = STAGE_1_ELITES[eliteIdx++];
      if (spawnElites(scene, anchor, area, e.type, e.count, hp, speed, damage))
        message = e.announce;
    }
    if (elites > endlessElites) {
      endlessElites = elites;
      const rotation = ENDLESS_ELITES.rotation;
      spawnElites(
        scene,
        anchor,
        area,
        rotation[(elites - 1) % rotation.length],
        1,
        hp,
        speed,
        damage,
      );
    }
    while (swarmIdx < STAGE_1_SWARMS.length && STAGE_1_SWARMS[swarmIdx].at <= now) {
      const s = STAGE_1_SWARMS[swarmIdx++];
      spawnSwarm(scene, anchor, area, s, s.count, hp, damage);
    }
    if (swarms > endlessSwarms) {
      endlessSwarms = swarms;
      const count = Math.min(
        ENDLESS_SWARM.countCap,
        Math.round(ENDLESS_SWARM.count + extraMin * ENDLESS_SWARM.countPerMinute),
      );
      spawnSwarm(scene, anchor, area, ENDLESS_SWARM.base, count, hp, damage);
    }
    if (message) announce(message);
  }
  if (tickTimer > EPSILON) return;
  // Preserve fractional ticks. A cursed party can cross several deadlines
  // in a 30 Hz frame. Cap catch-up after a stall and keep quota fills bounded.
  const interval = maxMode
    ? 0.05
    : Math.max(ENDLESS_GROWTH.intervalFloor, wave.interval - extraMin * 0.02) /
      Math.max(1, 1 + (pressure - 1) * 0.5);
  const ticks = 1 + Math.floor((EPSILON - tickTimer) / interval);
  tickTimer += ticks * interval;

  const alive = arenaCount();
  if (alive >= MAX_ENEMIES) return;
  const filling = alive < minAlive;
  const count = Math.min(
    MAX_ENEMIES - alive,
    filling ? Math.min(minAlive - alive, MAX_FILL_PER_TICK) : wave.pool.length * Math.min(ticks, 4),
  );
  for (let i = 0; i < count; i++) {
    // A large refill should reach separated squad members on the same tick.
    const p = players[(start + i) % players.length];
    const type = !filling
      ? wave.pool[i % wave.pool.length].type
      : maxMode
        ? MAX_POOL[Math.floor(Math.random() * MAX_POOL.length)]
        : pickFromPool(wave.pool);
    const point = edgeSpawnPos(
      p.position.x,
      p.position.z,
      p.velocity?.x,
      p.velocity?.z,
      area,
      players,
    );
    if (point) spawnEnemy(scene, point.x, point.z, type, hp, speed, false, damage);
  }
}

const MAX_POOL = [EnemyType.VIRUS, EnemyType.GLITCH, EnemyType.VIRUS, EnemyType.FIREWALL];

function spawnElites(
  scene: Scene,
  anchor: Point,
  area: Area,
  type: EnemyType,
  count: number,
  hp: number,
  speed: number,
  damage: number,
) {
  const n = Math.min(count, formationRoom());
  let spawned = false;
  for (let i = 0; i < n; i++) {
    const p = edgeSpawnPos(anchor.x, anchor.z, 0, 0, area, players);
    if (!p) continue;
    spawnEnemy(scene, p.x, p.z, type, hp, speed, false, damage);
    spawned = true;
  }
  return spawned;
}

function spawnSwarm(
  scene: Scene,
  anchor: Point,
  area: Area,
  s: Pick<SwarmEvent, 'kind' | 'type' | 'hpMult' | 'speedMult'>,
  count: number,
  hp: number,
  damage: number,
) {
  const n = Math.min(count, formationRoom());
  if (n <= 0) return;
  const { rx, rz, limitX, limitZ } = area;
  const ring = s.kind === 'ring';
  if (ring) announce('THE HORDE CLOSES IN');
  // Slide a line as a whole along its wall. If that wall is too close, use
  // the opposite side. Only obstructed slots fall back to the surrounding arc.
  const centerX = Math.max(-limitX + rx, Math.min(limitX - rx, anchor.x));
  const offset = !ring && Math.random() < 0.5 ? -rz : rz;
  const z = anchor.z + (Math.abs(anchor.z + offset) <= limitZ ? offset : -offset);
  for (let i = 0; i < n; i++) {
    const x = centerX + (n === 1 ? 0 : ((2 * i) / (n - 1) - 1) * rx);
    const p =
      !ring && clear(x, z, area, players)
        ? { x, z }
        : ringPoint(anchor.x, anchor.z, (i / n) * Math.PI * 2, area, players);
    if (p) spawnEnemy(scene, p.x, p.z, s.type, hp * s.hpMult, s.speedMult, false, damage);
  }
}

export function getSpawnerDebugInfo() {
  return { gameTime, minAlive, alive: arenaCount() };
}

if (DEBUG) {
  (window as unknown as { __spawner: object }).__spawner = {
    info: getSpawnerDebugInfo,
    setTime: resumeTimeline,
  };
}
