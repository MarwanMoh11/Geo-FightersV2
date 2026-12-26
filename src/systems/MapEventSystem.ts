/** The host chooses event sites and applies damage. Every seat renders from
 * the same run clock. A promoted guest continues the current event in place. */
import { Vector3, type Group, type Scene, Mesh, MeshBasicMaterial, PlaneGeometry } from 'three';
import { getCurrentLevel, LEVEL_DATA_CORE } from '../core/LevelData';
import { addMark, markAt, validMarks, STRIKE_DELAY, STRIKE_FADE, type Strike } from './strikes';
import { DEBUG } from '../core/debug';
import { world, type Entity } from '../core/world';
import { uiState, announce } from '../core/UIState.svelte';
import { playCollect, playLevelUp, playExplosion } from '../core/audio';
import { getGameTime, spawnChest } from './ChestSystem';
import { getReadyRelaySpots } from './BreachSystem';
import { handleEnemyDeath } from './CollisionSystem';
import { choosing, hitPlayer, livingPlayers, nearestPilot } from './CombatPlayers';
import { setRailGlow } from './LevelSystem';
import { beacon, maglev, removeSignal, strikeField, animateStrikes } from './arenaSignals';
import { nearbySite, TRACK_HALF_WIDTH, TRAIN_HALF_LENGTH } from './eventSites';
import type { Poi } from './WayfindingSystem';

const FIRST = 20,
  PERIOD = 75,
  RELAY_AT = 50;
const PREP = 3,
  SPEED = 100,
  START = -93;
const DISTRICTS = [
  { name: 'NORTH DECK', x1: -70, z1: -70, x2: 70, z2: 0 },
  { name: 'SOUTH DECK', x1: -70, z1: 0, x2: 70, z2: 70 },
];
const rotation = ['supply', 'maglev', 'supply', 'surge'] as const;
const coreRotation = ['strike', 'supply', 'strike', 'surge'] as const;
type Kind = (typeof rotation)[number] | 'relay' | 'strike';
interface ActiveEvent {
  k: Kind;
  x: number;
  z: number;
  at: number;
  marks?: Strike[];
  spent?: boolean;
}
export interface MapEvents {
  turn: number;
  relay: boolean;
  live?: ActiveEvent;
}
let schedule: MapEvents = { turn: 0, relay: false };
let signal: Group | undefined;
let district: Mesh | undefined;
let forced: Kind | undefined;
let visualAge = 0;

export function captureMapEvents(): MapEvents {
  return { turn: schedule.turn, relay: schedule.relay, live: schedule.live };
}
function clearEvent() {
  removeSignal(signal);
  removeSignal(district);
  signal = district = undefined;
  setRailGlow(false);
  uiState.neonSurge = null;
  uiState.hazardWarning = '';
  schedule.live = undefined;
  visualAge = 0;
}
export function resetMapEvents() {
  clearEvent();
  forced = undefined;
  schedule = { turn: 0, relay: false };
}

export function getEventPois(): Poi[] {
  const event = schedule.live;
  if (!event || event.k === 'maglev' || event.k === 'strike') return [];
  return [
    {
      x: event.x,
      z: event.z,
      label: event.k === 'supply' ? 'Supply' : event.k === 'relay' ? 'Relay' : '2× XP',
      color: event.k === 'relay' ? '#36e6ff' : '#ffd75e',
      maxDist: 65,
    },
  ];
}

function showEvent(scene: Scene, event: ActiveEvent, quiet = false) {
  clearEvent();
  schedule.live = event;
  const { k, x, z } = event;
  if (k === 'strike' && event.marks) {
    signal = strikeField(scene, event.marks);
    if (!quiet) {
      announce('ORBITAL STRIKE · EVADE THE CIRCLES');
      playCollect(0.54);
    }
    return;
  }
  if (k === 'maglev') {
    setRailGlow(true);
    signal = maglev(scene);
    if (!quiet) {
      announce('MAGLEV INBOUND · CLEAR THE TRACKS');
      playCollect(0.58);
    }
    return;
  }
  signal = beacon(scene, x, z, k === 'relay' ? 0x36e6ff : 0xffd75e);
  if (k === 'surge') {
    const area = DISTRICTS[Number(z > 0)];
    uiState.neonSurge = { ...area, timer: 25 };
    district = new Mesh(
      new PlaneGeometry(area.x2 - area.x1, area.z2 - area.z1),
      new MeshBasicMaterial({
        color: 0xffc13c,
        transparent: true,
        opacity: 0.095,
        depthWrite: false,
      }),
    );
    district.rotation.x = -Math.PI / 2;
    district.position.set(x, 0.05, z);
    district.renderOrder = 4;
    scene.add(district);
    if (!quiet) announce(area.name + ' · DOUBLE XP');
  } else if (!quiet) {
    announce(k === 'supply' ? 'SUPPLY DROP INBOUND' : 'RELAY DETECTED · BREACH FOR A BUFF');
    playLevelUp();
  }
}

export function applyMapEvents(state: MapEvents, scene: Scene, clock: number, quiet: boolean) {
  if (!state || !Number.isInteger(state.turn) || state.turn < 0 || typeof state.relay !== 'boolean')
    return;
  schedule.turn = state.turn;
  schedule.relay = state.relay;
  const event = state.live;
  if (!event) {
    if (schedule.live) clearEvent();
    return;
  }
  if (
    !['maglev', 'surge', 'supply', 'relay', 'strike'].includes(event.k) ||
    !Number.isFinite(event.x) ||
    !Number.isFinite(event.z) ||
    !Number.isFinite(event.at) ||
    event.at > clock + 1 ||
    Math.abs(event.x) > 80 ||
    Math.abs(event.z) > 80
  )
    return;
  if (event.k === 'strike' && (!validMarks(event.marks) || typeof event.spent !== 'boolean'))
    return;
  if (schedule.live?.k !== event.k || schedule.live.at !== event.at) showEvent(scene, event, quiet);
  else if (event.spent) schedule.live.spent = true;
  visualAge = Math.max(0, clock - event.at);
}

function supply(scene: Scene, { x, z }: ActiveEvent) {
  if (Math.random() < 0.6) spawnChest(scene, x, z, Math.random() < 0.3 ? 'rare' : 'common');
  else
    for (const [i, pickupType] of ['medkit', 'magnet', 'bomb'].entries()) {
      const a = (i * Math.PI * 2) / 3;
      world.add({
        isPickup: true,
        pickupType,
        position: new Vector3(x + Math.cos(a) * 2, 0.8, z + Math.sin(a) * 2),
        velocity: new Vector3(),
      });
    }
}

function trainImpact(scene: Scene, x: number) {
  // The warning lights mark the exact danger zone. All clients see the
  // warning for three seconds before the nose crosses the playing field.
  for (const e of world.with('isEnemy', 'health')) {
    if (
      !e.health ||
      e.health.current <= 0 ||
      e.isBoss ||
      e.isVault ||
      e.isICE ||
      Math.abs(e.position.z) > TRACK_HALF_WIDTH ||
      Math.abs(e.position.x - x) > TRAIN_HALF_LENGTH
    )
      continue;
    const nearest = nearestPilot(e.position);
    e.health.current = 0;
    handleEnemyDeath(e, scene, '', 0x70ffff, nearest?.connectionId);
  }
  for (const p of livingPlayers) {
    if (
      Math.abs(p.position.z) <= TRACK_HALF_WIDTH &&
      Math.abs(p.position.x - x) <= TRAIN_HALF_LENGTH
    ) {
      hitPlayer(p, 25, 1, 1, 0, 12, 'train');
    }
  }
}

const victims: Entity[] = [];
function strikeImpact(scene: Scene, marks: Strike[]) {
  // Collect before removing enemies. A virus can spawn shards during death.
  victims.length = 0;
  for (const e of world.with('isEnemy', 'health')) {
    if (!e.health || e.health.current <= 0 || e.isBoss || e.isVault || e.isICE) continue;
    if (markAt(marks, e.position)) victims.push(e);
  }
  for (const e of victims) {
    e.health!.current = 0;
    handleEnemyDeath(e, scene, '', 0xff4774, markAt(marks, e.position)?.owner);
  }
  victims.length = 0;
  for (const p of livingPlayers) {
    if (p.isDiving || p.terminalId) continue;
    const hit = markAt(marks, p.position);
    if (hit) hitPlayer(p, 20, 1, p.position.x - hit.x, p.position.z - hit.z, 10, 'strike');
  }
}

function tickEvent(scene: Scene, authority: boolean, age: number) {
  const event = schedule.live;
  if (!event || !signal) return;
  if (event.k === 'strike' && event.marks) {
    const me = world.with('isLocalPlayer').first;
    const exposed = me && !me.isDiving && !me.terminalId && markAt(event.marks, me.position);
    uiState.hazardWarning =
      exposed && age < STRIKE_DELAY ? 'Leave the circle · ' + Math.ceil(STRIKE_DELAY - age) : '';
    animateStrikes(signal, age);
    if (age >= STRIKE_DELAY && !signal.userData.detonated) {
      signal.userData.detonated = true;
      if (age < STRIKE_DELAY + STRIKE_FADE) playExplosion();
    }
    if (!authority) return;
    if (!event.spent && age >= STRIKE_DELAY) {
      event.spent = true;
      strikeImpact(scene, event.marks);
    }
    if (age >= STRIKE_DELAY + STRIKE_FADE) clearEvent();
    return;
  }
  if (event.k === 'maglev') {
    const x = START + Math.max(0, age - PREP) * SPEED;
    signal.visible = age >= PREP;
    signal.position.x = x;
    const me = world.with('isLocalPlayer').first;
    const near = me && Math.abs(me.position.z) < TRACK_HALF_WIDTH + 1;
    uiState.hazardWarning =
      near && x < (me?.position.x ?? 0) + TRAIN_HALF_LENGTH
        ? age < PREP
          ? 'Clear the tracks · ' + Math.ceil(PREP - age)
          : 'Clear the tracks!'
        : '';
    if (!authority) return;
    if (age >= PREP) trainImpact(scene, x);
    if (x >= -START) clearEvent();
    return;
  }
  signal.rotation.y = age * 2;
  signal.scale.setScalar(1 + 0.08 * Math.sin(age * 6));
  if (uiState.neonSurge) uiState.neonSurge.timer = Math.max(0, 25 - age);
  if (!authority) return;
  if (event.k === 'supply' && age >= 1.6) {
    supply(scene, event);
    clearEvent();
  } else if ((event.k === 'relay' && age >= 4) || (event.k === 'surge' && age >= 25)) clearEvent();
}

export function MapEventSystem(dt: number, scene: Scene) {
  const authority = !uiState.isMultiplayer || uiState.isHost;
  if (!authority) {
    visualAge += dt;
    tickEvent(scene, false, visualAge);
    return;
  }
  const time = getGameTime();
  if (schedule.live) {
    tickEvent(scene, true, time - schedule.live.at);
    if (schedule.live && !forced) return;
  }
  if (!livingPlayers.length) return;
  const player = livingPlayers[schedule.turn % livingPlayers.length];
  const pos = player.position;
  if (!schedule.relay && time >= RELAY_AT) {
    schedule.relay = true;
    const relays = getReadyRelaySpots();
    const d = (p: { x: number; z: number }) => (p.x - pos.x) ** 2 + (p.z - pos.z) ** 2;
    const nearest = relays.sort((a, b) => d(a) - d(b))[0];
    if (nearest && time < RELAY_AT + 5 && !forced) {
      showEvent(scene, { k: 'relay', at: time, x: nearest.x, z: nearest.z });
      return;
    }
  }
  const core = getCurrentLevel() === LEVEL_DATA_CORE;
  const cycle = core ? coreRotation : rotation;
  if (!forced && time < FIRST + schedule.turn * (core ? 35 : PERIOD)) return;
  const k = forced ?? cycle[schedule.turn++ % cycle.length];
  forced = undefined;
  if (k === 'strike') {
    const marks: Strike[] = [];
    for (const p of livingPlayers) {
      if (!p.isDiving && !p.terminalId && !choosing(p)) addMark(marks, p.position, p.connectionId);
    }
    if (marks.length)
      showEvent(scene, { k, x: marks[0].x, z: marks[0].z, marks, at: time, spent: false });
    return;
  }
  const { x, z } =
    k === 'supply'
      ? nearbySite(pos, 3.2)
      : { x: 0, z: k === 'surge' ? (Math.random() < 0.5 ? -35 : 35) : 0 };
  showEvent(scene, { k, x, z, at: time });
}

if (DEBUG) {
  Object.assign(window, {
    __fireEvent: (kind: Kind) => {
      if (kind === 'supply' || kind === 'maglev' || kind === 'surge' || kind === 'strike')
        forced = kind;
    },
  });
}
