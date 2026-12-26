import { ownerOf, creditDamage, awardCredits } from './CombatPlayers';
import { recalculateStats } from '../core/loadout';
import { canLevelUp } from '../core/WeaponRegistry';
import { DEBUG } from '../core/debug';
// --- BREACH SYSTEM (Phase 1.96: JACK IN) ---
// Every interactable building is an enterable node behind a glowing door.
// One universal grammar teaches itself: glowing door = stand in it = JACK IN.
//
// This module owns:
//   • the node registry (4 SUPPLY DEPOTs, ARMORY, DATA BANK, 3 RELAY TOWERs,
//     SUBSTATION, STASH DEN) and their door dressing — additive door quads,
//     ground rings, one merged power-line mesh, camera-facing holo-signs
//   • the door prompt (E = jack in, Q = OVERCLOCK ×2, F = SKELETON KEY)
//   • the breach lifecycle: the GridRunner mini-game itself lives in
//     BreachOverlay.svelte (pure DOM); it reports back via resolveBreach()
//   • rewards, fail lockouts, the ICE TRACER, and the defend-the-hacker
//     shield drain in co-op
//
// Performance: all dressing is static geometry built once (~10 small quads +
// rings, ~10 sprites, 1 merged strip mesh); the per-frame cost is one distance
// check across ~10 nodes and a handful of material opacity writes.

import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { world, type Entity } from '../core/world';

import { uiState, announce } from '../core/UIState.svelte.ts';
import { spawnEnemy } from '../core/factories';
import { EnemyType } from '../core/enemyTypes';
import { spawnChest } from './ChestSystem';
import { handleEnemyDeath } from './CollisionSystem';
import { playChestOpen, playLevelUp, playMenuBuy } from '../core/audio';
import { haptics } from '../core/haptics';
import {
  grantShrineBuff,
  grantScavengerChip,
  setShrineReadyByKind,
  SHRINE_SPOTS,
  type ShrineKind,
} from './ShrineSystem';
import { upgradeRandomOwnedWeapon, flushDeferredLevelUps } from './UpgradeSystem';
import { resetVirtualJoystick, controlsEnabled } from './InputSystem';
import type { Poi } from './WayfindingSystem';
import { enterDive, spawnAmbush, resetBreachDiveSystem } from './BreachDiveSystem';
import {
  ROOTKIT_KINDS,
  qualifiesForRootkit,
  tryGrantRootkit,
  formatBehaviourTag,
} from '../core/ExploitRegistry';

export type BreachKind = 'depot' | 'armory' | 'bank' | 'relay' | 'substation' | 'stashden';

export interface DiveOutcome {
  overclock: boolean;
  security: number;
  trace: number;
  traceMax: number;
  elapsed: number;
  verb: BreachKind;
  /** 0..1 verb-specific payout bonus (the stash den's banked stack). */
  bonus: number;
}

interface NodeDef {
  id: string;
  kind: BreachKind;
  name: string;
  icon: string;
  color: number;
  /** Building center (sign anchor) */
  x: number;
  z: number;
  /** Sign height above ground */
  signY: number;
  /** Door trigger point (just outside the building face) */
  doorX: number;
  doorZ: number;
  /** Outward-facing unit direction of the door */
  dirX: number;
  dirZ: number;
  /** Door quad height */
  doorH: number;
  shrineKind?: ShrineKind;
}

export interface BreachNode extends NodeDef {
  cooldown: number;
  doorMat: THREE.MeshBasicMaterial | null;
  ringMat: THREE.MeshBasicMaterial | null;
  sign: THREE.Sprite | null;
  // Permanent "BREACHED" state — flipped true the moment a dive is WON on
  // this node (set by BreachDiveSystem's exit-win handler, NOT on entry).
  opened: boolean;
  /**
   * Co-op: connection id of the player currently jacked into this node, or ''
   * when free. Host-authoritative — two players must not dive the same node,
   * and everyone's door should read "IN USE" while a teammate is inside.
   */
  claimedBy: string;
  /** Display name of the claimer, for the door prompt / HUD. */
  claimedName: string;
  version?: number;
  claimSecurity?: number;
  claimOverclock?: boolean;
  shield?: number;
  pressure?: number;
}

const DOOR_RADIUS = 3.2;
const COOLDOWN_WIN = 60;
const COOLDOWN_WIN_DEPOT = 45;
const COOLDOWN_FAIL = 20;
const COOLDOWN_ABORT = 5;

function buildNodeDefs(): NodeDef[] {
  const defs: NodeDef[] = [];

  // Positions mirror THE PIT's LevelData obstacles — keep them in sync.

  // SUPPLY DEPOTS: the four wall-inset vending machines, doors facing the
  // arena. The gentle tutorial nodes.
  const depots = [
    { x: 0, z: -60, dx: 0, dz: 1, half: 2 }, // north wall, faces south
    { x: 0, z: 60, dx: 0, dz: -1, half: 2 }, // south wall, faces north
    { x: 60, z: 20, dx: -1, dz: 0, half: 2 }, // east wall, faces west
    { x: -60, z: -20, dx: 1, dz: 0, half: 2 }, // west wall, faces east
  ];
  depots.forEach((d, i) => {
    defs.push({
      id: `depot_${i + 1}`,
      kind: 'depot',
      name: 'SUPPLY DEPOT',
      icon: '🛒',
      color: 0xffd75e,
      x: d.x,
      z: d.z,
      signY: 6.4,
      doorX: d.x + d.dx * (d.half + 1.2),
      doorZ: d.z + d.dz * (d.half + 1.2),
      dirX: d.dx,
      dirZ: d.dz,
      doorH: 2.6,
    });
  });

  // ARMORY: NW corner bunker (16×16, h12), door on the south face
  defs.push({
    id: 'armory',
    kind: 'armory',
    name: 'ARMORY',
    icon: '🔫',
    color: 0xff8c3a,
    x: -52,
    z: -52,
    signY: 14,
    doorX: -52,
    doorZ: -52 + 9.2,
    dirX: 0,
    dirZ: 1,
    doorH: 4,
  });

  // DATA BANK: NE vault (16×14, h10), door south
  defs.push({
    id: 'databank',
    kind: 'bank',
    name: 'DATA BANK',
    icon: '🏦',
    color: 0xffcc33,
    x: 52,
    z: -52,
    signY: 12,
    doorX: 52,
    doorZ: -52 + 8.2,
    dirX: 0,
    dirZ: 1,
    doorH: 4,
  });

  // SUBSTATION: SW power block (14×14, h8), door north
  defs.push({
    id: 'substation',
    kind: 'substation',
    name: 'SUBSTATION',
    icon: '🔌',
    color: 0x9dff57,
    x: -52,
    z: 52,
    signY: 10,
    doorX: -52,
    doorZ: 52 - 8.2,
    dirX: 0,
    dirZ: -1,
    doorH: 3.6,
  });

  // STASH DEN: SE smuggler front (13×13, h7), door west
  defs.push({
    id: 'stashden',
    kind: 'stashden',
    name: 'STASH DEN',
    icon: '🔒',
    color: 0xc46bff,
    x: 52,
    z: 52,
    signY: 9,
    doorX: 52 - 7.7,
    doorZ: 52,
    dirX: -1,
    dirZ: 0,
    doorH: 3.4,
  });

  // RELAY TOWERS: the three shrine structures; the "door" is a free-standing
  // holo-gate on the plaza side of the pillar.
  for (const s of SHRINE_SPOTS) {
    defs.push({
      id: `relay_${s.kind}`,
      kind: 'relay',
      name: s.name,
      icon: s.kind === 'fire' ? '⚡' : s.kind === 'armor' ? '🛡️' : '💨',
      color: s.color,
      x: s.x,
      z: s.z,
      signY: 6.4,
      doorX: s.x,
      doorZ: s.z + 3.4,
      dirX: 0,
      dirZ: 1,
      doorH: 3.2,
      shrineKind: s.kind,
    });
  }

  return defs;
}

const nodes: BreachNode[] = buildNodeDefs().map((d) => ({
  ...d,
  cooldown: 0,
  doorMat: null,
  ringMat: null,
  sign: null,
  opened: false,
  claimedBy: '',
  claimedName: '',
}));

let initialized = false;
let sceneRef: THREE.Scene | null = null;
let firstBreachDone = false;
let keysBound = false;

function cssColor(hex: number): string {
  return '#' + hex.toString(16).padStart(6, '0');
}

/** Security ramps with run time; the very first breach of a run is a gimme. */
function computeSecurity(): number {
  return firstBreachDone || world.with('isLocalPlayer').first?.hasBreached ? timedSecurity() : 0;
}
function timedSecurity() {
  const t = uiState.gameTime;
  return t < 150 ? 1 : t < 330 ? 2 : 3;
}

// --- DRESSING ---

/** Holo-sign: icon + name on a rounded dark plate, camera-facing sprite. */
function makeSign(icon: string, name: string, color: number): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 340;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  const css = cssColor(color);

  ctx.fillStyle = 'rgba(5, 11, 20, 0.82)';
  ctx.strokeStyle = css;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(4, 4, canvas.width - 8, canvas.height - 8, 14);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '40px sans-serif';
  ctx.fillText(icon, 44, 50);
  ctx.font = 'bold 34px monospace';
  ctx.fillStyle = css;
  ctx.shadowColor = css;
  ctx.shadowBlur = 10;
  ctx.fillText(name, (canvas.width + 52) / 2, 42);
  ctx.shadowBlur = 0;
  ctx.font = 'bold 17px monospace';
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fillText('— JACK IN —', (canvas.width + 52) / 2, 72);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }),
  );
  sprite.scale.set(8.5, 2.4, 1);
  return sprite;
}

function initDressing(scene: THREE.Scene): void {
  const stripParts: THREE.BufferGeometry[] = [];
  const _m = new THREE.Matrix4();
  const _c = new THREE.Color();

  for (const node of nodes) {
    // Door quad: the universal "you can enter me" beacon
    const doorMat = new THREE.MeshBasicMaterial({
      color: node.color,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const door = new THREE.Mesh(new THREE.PlaneGeometry(3.4, node.doorH), doorMat);
    door.position.set(
      node.doorX - node.dirX * 0.7,
      node.doorH / 2 + 0.05,
      node.doorZ - node.dirZ * 0.7,
    );
    door.rotation.y = Math.atan2(node.dirX, node.dirZ);
    scene.add(door);
    node.doorMat = doorMat;

    // Ground ring at the trigger point (pulses while ready)
    const ringMat = new THREE.MeshBasicMaterial({
      color: node.color,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.3, 2.8, 28), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(node.doorX, 0.06, node.doorZ);
    ring.renderOrder = 4; // ground decal — mobile depth buffers z-fight coplanar layers
    scene.add(ring);
    node.ringMat = ringMat;

    // Holo-sign above the structure
    const sign = makeSign(node.icon, node.name, node.color);
    sign.position.set(node.x, node.signY, node.z);
    scene.add(sign);
    node.sign = sign;

    // Power line: an emissive strip running from the street to the door
    // (merged below into a single mesh with vertex colors)
    const len = 13;
    const strip = new THREE.BoxGeometry(0.5, 0.05, len).toNonIndexed();
    _m.makeRotationY(Math.atan2(node.dirX, node.dirZ));
    strip.applyMatrix4(_m);
    _m.makeTranslation(
      node.doorX + node.dirX * (len / 2 + 1),
      0.03,
      node.doorZ + node.dirZ * (len / 2 + 1),
    );
    strip.applyMatrix4(_m);
    _c.setHex(node.color);
    const count = strip.attributes.position.count;
    const colors = new Float32Array(count * 3);
    for (let v = 0; v < count; v++) {
      colors[v * 3] = _c.r;
      colors[v * 3 + 1] = _c.g;
      colors[v * 3 + 2] = _c.b;
    }
    strip.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    stripParts.push(strip);
  }

  const strips = new THREE.Mesh(
    BufferGeometryUtils.mergeGeometries(stripParts),
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  strips.renderOrder = 4; // ground decal — mobile depth buffers z-fight coplanar layers
  scene.add(strips);
}

function setNodeReadyLook(node: BreachNode, ready: boolean): void {
  // BREACHED scar: a permanently-breached node never pulses again. The
  // door tints toward charred red and the ready-ring is killed. The
  // sign is also dimmed (it's no longer interactive).
  if (node.opened) {
    if (node.doorMat) {
      node.doorMat.color.setHex(0x440a14);
      node.doorMat.opacity = ready ? 0.55 : 0.18;
    }
    if (node.ringMat) {
      node.ringMat.color.setHex(0x6a0a14);
      node.ringMat.opacity = ready ? 0.25 : 0.1;
    }
    if (node.sign) node.sign.material.opacity = 0.3;
    return;
  }
  if (node.doorMat) {
    node.doorMat.color.setHex(node.color);
    node.doorMat.opacity = ready ? 0.8 : 0.1;
  }
  if (node.ringMat) {
    node.ringMat.color.setHex(node.color);
    node.ringMat.opacity = ready ? 0.45 : 0.06;
  }
  if (node.sign) node.sign.material.opacity = ready ? 1 : 0.3;
  if (node.shrineKind) setShrineReadyByKind(node.shrineKind, ready);
}

// --- POIS ---

/** Ready doors get wayfinding arrows; depots only signpost when nearby. */
/**
 * Collect POIs for breach doors that are off cooldown (ready to jack into).
 *
 * @returns {Poi[]} list of breach door POIs for the wayfinding system
 */
export function getBreachPois(): Poi[] {
  const pois: Poi[] = [];
  for (const node of nodes) {
    if (node.cooldown > 0 || node.claimedBy) continue;
    pois.push({
      x: node.doorX,
      z: node.doorZ,
      label: node.kind === 'depot' ? 'Depot' : 'Breach',
      color: cssColor(node.color),
      maxDist: node.kind === 'depot' ? 14 : 23,
    });
  }
  return pois;
}

/** MapEventSystem's opening choreography points at the nearest ready relay. */
/**
 * Return positions of relay towers that are off cooldown and ready to breach.
 *
 * @returns {{ x: number; z: number }[]} ready relay positions
 */
export function getReadyRelaySpots(): { x: number; z: number }[] {
  return nodes
    .filter((n) => n.kind === 'relay' && n.cooldown <= 0)
    .map((n) => ({ x: n.x, z: n.z }));
}

/** Check whether a breach node has been permanently breached (opened=true). */
export function isNodeBreached(id: string): boolean {
  return nodes.some((n) => n.id === id && n.opened);
}

// The terminal, its shield and all world drops belong to the host. The owner
// plays the hack and dive locally, then receives the confirmed build reward.
export interface NetNodeState {
  id: string;
  cd: number;
  op: boolean;
  by: string;
  bn: string;
  v?: number;
  oc?: boolean;
  sec?: number;
  hp?: number;
}

export interface BreachReport {
  nodeId: string;
  version: number;
  outcome: 'win' | 'fail' | 'abort';
  trace?: number;
  bonus?: number;
  elapsed?: number;
}
interface Receipt {
  nodeId: string;
  version: number;
  key: boolean;
  security: number;
  overclock: boolean;
  trace: number;
  bonus: number;
  fallback: boolean;
}

function selfId() {
  return netGetLocalId() ?? '';
}
let netGetLocalId: () => string | undefined = () => undefined;
let netSendRequest: (reqType: string, data: unknown) => void = () => {};
let netSendDirect: (targetId: string, eventType: string, data: unknown) => void = () => {};
let netBroadcast: (eventType: string, data: unknown) => void = () => {};
export function bindBreachNet(hooks: {
  getLocalId: () => string | undefined;
  sendRequest: (reqType: string, data: unknown) => void;
  sendDirect: (targetId: string, eventType: string, data: unknown) => void;
  broadcast: (eventType: string, data: unknown) => void;
}) {
  netGetLocalId = hooks.getLocalId;
  netSendRequest = hooks.sendRequest;
  netSendDirect = hooks.sendDirect;
  netBroadcast = hooks.broadcast;
}

function seat(id: string) {
  for (const p of world.with('isPlayer')) if (p.connectionId === id) return p;
}

export function netCollectNodeStates(): NetNodeState[] {
  return nodes.map((n) => ({
    id: n.id,
    cd: Math.max(0, Math.round(n.cooldown * 10) / 10),
    op: n.opened,
    by: n.claimedBy,
    bn: n.claimedName,
    v: n.version,
    oc: n.claimOverclock || undefined,
    sec: n.claimSecurity,
    hp: n.shield,
  }));
}

export function netApplyNodeStates(list: NetNodeState[]) {
  if (!Array.isArray(list)) return;
  for (const s of list) {
    if (
      !s ||
      typeof s.id !== 'string' ||
      typeof s.by !== 'string' ||
      typeof s.bn !== 'string' ||
      !Number.isFinite(s.cd) ||
      s.cd < 0 ||
      s.cd > 120 ||
      !Number.isSafeInteger(s.v ?? 0)
    )
      continue;
    const node = nodes.find((n) => n.id === s.id);
    if (!node || (s.v ?? 0) < (node.version ?? 0)) continue;
    const ready = node.cooldown <= 0 && !node.claimedBy;
    const before = node.opened;
    node.version = s.v ?? 0;
    node.cooldown = s.cd;
    node.opened = s.op === true;
    node.claimedBy = s.by;
    node.claimedName = s.bn;
    node.claimOverclock = s.oc === true;
    node.claimSecurity = Number.isInteger(s.sec) ? s.sec : undefined;
    node.shield = typeof s.hp === 'number' && Number.isFinite(s.hp) ? clamp01(s.hp) : undefined;
    const active = uiState.breach?.nodeId ?? uiState.dive?.nodeId;
    if (
      !uiState.isHost &&
      active === node.id &&
      node.version > currentVersion &&
      node.claimedBy !== selfId()
    )
      cancelBreach('TERMINAL DISCONNECTED');
    const after = node.cooldown <= 0 && !node.claimedBy;
    if (ready !== after || before !== node.opened) setNodeReadyLook(node, after);
  }
}

function pushNodeStates() {
  if (uiState.isMultiplayer && uiState.isHost)
    netBroadcast('breach-nodes', { nodes: netCollectNodeStates() });
}

function deny(id: string, reason: string) {
  if (id === selfId()) netOnBreachDenied(reason);
  else netSendDirect(id, 'breach-denied', { reason });
  return false;
}

function release(node: BreachNode, cooldown: number) {
  const p = ownerOf(node.claimedBy) ?? seat(node.claimedBy);
  if (p) {
    p.terminalId = undefined;
    p.breachShield = undefined;
    p.breachPhase = undefined;
    p.isDiving = false;
    p.invulnTimer = Math.max(p.invulnTimer ?? 0, 0.65);
  }
  node.version = (node.version ?? 0) + 1;
  node.claimedBy = '';
  node.claimedName = '';
  node.claimOverclock = node.claimSecurity = node.shield = undefined;
  node.cooldown = cooldown;
  setNodeReadyLook(node, false);
  pushNodeStates();
}

export function netHandleClaim(
  fromId: string,
  fromName: string,
  nodeId: string,
  overclock = false,
  key = false,
) {
  if (!uiState.isHost || !fromId) return false;
  const node = nodes.find((n) => n.id === nodeId);
  const p = seat(fromId);
  if (!node || !p || !p.health || p.health.current <= 0 || p.away)
    return deny(fromId, 'NODE UNAVAILABLE');
  if (node.cooldown > 0) return deny(fromId, 'COOLING DOWN');
  if (node.claimedBy || nodes.some((n) => n.claimedBy === fromId))
    return deny(fromId, 'TERMINAL IN USE');
  // Account for a short movement update in flight while the reliable claim
  // overtakes it. Never allow a remote pilot to open a terminal across the map.
  if (Math.hypot(p.position.x - node.doorX, p.position.z - node.doorZ) > DOOR_RADIUS + 1.25)
    return deny(fromId, 'MOVE CLOSER TO THE DOOR');
  const keys = p.isLocalPlayer ? uiState.skeletonKeys : (p.keysHeld ?? 0);
  if (key && keys < 1) return deny(fromId, 'NO SKELETON KEY');

  node.version = (node.version ?? 0) + 1;
  node.claimedBy = fromId;
  node.claimedName = fromName;
  node.claimSecurity = p.hasBreached ? timedSecurity() : 0;
  node.claimOverclock = overclock && !key;
  p.hasBreached = true;
  p.terminalId = node.id;
  p.breachPhase = 'hack';
  p.breachShield = node.shield = 1;
  p.isDiving = true;
  p.velocity.set(0, 0, 0);
  p.invulnTimer = Math.max(0.35, p.invulnTimer ?? 0);
  setNodeReadyLook(node, false);
  if (key) {
    p.keysHeld = keys - 1;
    if (p.isLocalPlayer) uiState.skeletonKeys = keys - 1;
    payBreach(node, p, true, 1, 0);
    release(node, winCooldown(node));
    return true;
  }
  pushNodeStates();
  if (!p.isLocalPlayer)
    netSendDirect(fromId, 'breach-granted', {
      nodeId,
      security: node.claimSecurity,
      version: node.version,
    });
  return true;
}
function winCooldown(node: BreachNode) {
  return node.kind === 'depot' ? COOLDOWN_WIN_DEPOT : COOLDOWN_WIN;
}

export function netHandleResolve(fromId: string, report: BreachReport) {
  if (!uiState.isHost || !fromId || !report || !['win', 'fail', 'abort'].includes(report.outcome))
    return;
  const node = nodes.find((n) => n.id === report.nodeId);
  if (!node || node.claimedBy !== fromId || report.version !== node.version) return;
  const p = seat(fromId);
  if (!p || p.away || !p.health || p.health.current <= 0) {
    release(node, COOLDOWN_ABORT);
    return;
  }
  const fraction = (n: unknown, defaultValue: number) =>
    typeof n === 'number' && Number.isFinite(n) ? clamp01(n) : defaultValue;
  const trace = fraction(report.trace, 1);
  if (report.outcome === 'win') {
    payBreach(node, p, false, trace, fraction(report.bonus, 0));
    node.opened = true;
    release(node, winCooldown(node));
    return;
  }
  if (report.outcome === 'fail') {
    if (typeof report.trace === 'number' && sceneRef)
      spawnAmbush(
        sceneRef,
        node,
        trace * 100,
        Math.min(120, Math.max(0, Number(report.elapsed) || 0)),
        node.claimOverclock === true,
      );
    else if ((node.claimSecurity ?? 0) >= 3 || node.claimOverclock) spawnTracer(node);
  }
  release(node, report.outcome === 'fail' ? COOLDOWN_FAIL : COOLDOWN_ABORT);
}

export function netReleaseNodesOf(id: string) {
  if (!id) return;
  for (const node of nodes) if (node.claimedBy === id) release(node, COOLDOWN_ABORT);
}

let pendingClaimNodeId = '';
let pendingClaimOverclock = false;
let pendingSince = 0;
let currentVersion = 0;
const received = new Map<string, number>();

export function netOnBreachGranted(nodeId: string, security: number, version: number) {
  const node = nodes.find((n) => n.id === nodeId);
  if (!node || !Number.isSafeInteger(version) || version < (node.version ?? 0)) return;
  if (
    nodeId !== pendingClaimNodeId ||
    !controlsEnabled() ||
    uiState.dive ||
    uiState.health.current <= 0
  ) {
    if (uiState.breach?.nodeId !== nodeId && !uiState.dive)
      netSendRequest('breach-resolve', { nodeId, version, outcome: 'abort' });
    pendingClaimNodeId = '';
    return;
  }
  pendingClaimNodeId = '';
  currentVersion = version;
  openBreachUI(node, security, pendingClaimOverclock);
}

export function netOnBreachDenied(reason: string) {
  pendingClaimNodeId = '';
  announce(reason || 'NODE UNAVAILABLE');
  haptics.hit();
}

function reportResolve(node: BreachNode, outcome: BreachReport['outcome'], dive?: DiveOutcome) {
  const report: BreachReport = {
    outcome,
    nodeId: node.id,
    version: currentVersion,
    trace: dive ? dive.trace / Math.max(1, dive.traceMax) : undefined,
    bonus: dive?.bonus,
    elapsed: dive?.elapsed,
  };
  if (uiState.isHost) netHandleResolve(selfId(), report);
  else netSendRequest('breach-resolve', report);
}

function requestClaim(node: BreachNode, overclock: boolean, key: boolean) {
  pendingClaimNodeId = node.id;
  pendingClaimOverclock = overclock;
  pendingSince = performance.now();
  uiState.breachPrompt = null;
  netSendRequest('breach-claim', { nodeId: node.id, overclock, key });
  haptics.select();
}

export function startBreach(overclock: boolean) {
  const prompt = uiState.breachPrompt;
  if (
    !prompt ||
    !controlsEnabled() ||
    uiState.dive ||
    pendingClaimNodeId ||
    uiState.health.current <= 0
  )
    return;
  const node = nodes.find((n) => n.id === prompt.nodeId);
  if (!node || node.cooldown > 0) return;
  if (uiState.isMultiplayer) {
    if (!uiState.isHost) return requestClaim(node, overclock, false);
    if (!netHandleClaim(selfId(), uiState.playerName || 'HOST', node.id, overclock)) return;
    currentVersion = node.version!;
  }
  openBreachUI(node, node.claimSecurity ?? prompt.security, overclock);
}

/** Actually open the mini-game overlay for a node we now own. */
function openBreachUI(node: BreachNode, security: number, overclock: boolean): void {
  firstBreachDone = true;
  uiState.breachPrompt = null;
  uiState.breachShield = 1;
  const me = world.with('isLocalPlayer').first;
  if (me && uiState.isMultiplayer) me.isDiving = true;
  // Park the fighter: a touch drag that opened the breach must not keep
  // steering the ship underneath the mini-game.
  resetVirtualJoystick();
  uiState.breach = {
    nodeId: node.id,
    kind: node.kind,
    name: node.name,
    icon: node.icon,
    color: cssColor(node.color),
    security,
    overclock,
  };
  playMenuBuy();
  haptics.select();
}

export function useSkeletonKey() {
  const prompt = uiState.breachPrompt;
  if (
    !prompt ||
    !controlsEnabled() ||
    uiState.dive ||
    pendingClaimNodeId ||
    uiState.skeletonKeys <= 0
  )
    return;
  const node = nodes.find((n) => n.id === prompt.nodeId);
  const p = world.with('isLocalPlayer').first;
  if (!node || !p || node.cooldown > 0 || !sceneRef || !p.health || p.health.current <= 0) return;
  if (uiState.isMultiplayer) {
    if (!uiState.isHost) return requestClaim(node, false, true);
    netHandleClaim(selfId(), uiState.playerName || 'HOST', node.id, false, true);
    return;
  }
  uiState.skeletonKeys--;
  payBreach(node, p, true, 1, 0);
  node.cooldown = winCooldown(node);
  setNodeReadyLook(node, false);
}

export function resolveBreach(outcome: BreachReport['outcome']) {
  const breach = uiState.breach;
  if (!breach) return;
  const node = nodes.find((n) => n.id === breach.nodeId);
  uiState.breach = null;
  if (!node) return;
  if (outcome === 'win') {
    enterDive(node, breach.overclock, breach.security, sceneRef);
    return;
  }
  if (outcome === 'fail') {
    announce('TRACE DETECTED — LOCKED OUT');
    haptics.hit();
    if (!uiState.isMultiplayer && (breach.security >= 3 || breach.overclock)) spawnTracer(node);
  }
  if (uiState.isMultiplayer) {
    reportResolve(node, outcome);
    const me = world.with('isLocalPlayer').first;
    if (me) me.isDiving = false;
  } else {
    node.cooldown = outcome === 'fail' ? COOLDOWN_FAIL : COOLDOWN_ABORT;
    setNodeReadyLook(node, false);
  }
  flushDeferredLevelUps();
}

export function completeBreachWin(node: BreachNode, outcome: DiveOutcome) {
  if (uiState.isMultiplayer) return reportResolve(node, 'win', outcome);
  const player = world.with('isLocalPlayer').first;
  if (!player) return;
  node.claimSecurity = outcome.security;
  node.claimOverclock = outcome.overclock;
  payBreach(
    node,
    player,
    false,
    clamp01(outcome.trace / Math.max(1, outcome.traceMax)),
    clamp01(outcome.bonus),
  );
  node.claimSecurity = node.claimOverclock = undefined;
  node.opened = true;
  node.cooldown = winCooldown(node);
  setNodeReadyLook(node, false);
}

export function completeBreachFail(node: BreachNode, outcome: DiveOutcome) {
  announce('DIVE ABORTED — LOCKED OUT');
  haptics.hit();
  if (uiState.isMultiplayer) return reportResolve(node, 'fail', outcome);
  if (sceneRef) spawnAmbush(sceneRef, node, outcome.trace, outcome.elapsed, outcome.overclock);
  node.cooldown = COOLDOWN_FAIL;
  setNodeReadyLook(node, false);
}

function payBreach(node: BreachNode, player: Entity, key: boolean, trace: number, bonus: number) {
  const scene = sceneRef;
  if (!scene) return;
  const overclock = node.claimOverclock === true;
  const quality = key
    ? 0.5
    : clamp01(0.35 + (1 - trace) * 0.55 + bonus * 0.2 + (overclock ? 0.1 : 0));
  const x = node.doorX + node.dirX * 2.5,
    z = node.doorZ + node.dirZ * 2.5;
  const receipt: Receipt = {
    nodeId: node.id,
    version: node.version ?? 0,
    security: node.claimSecurity ?? 0,
    overclock,
    trace,
    bonus,
    key,
    fallback: false,
  };
  function credits(value: number) {
    awardCredits(player, value);
  }
  switch (node.kind) {
    case 'depot': {
      const types = ['medkit', 'magnet', 'bomb'];
      const count = scaleQty(overclock ? 4 : 2, quality);
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2;
        world.add({
          isPickup: true,
          pickupType: types[Math.floor(Math.random() * 3)],
          position: new THREE.Vector3(x + Math.cos(a) * 1.8, 0.8, z + Math.sin(a) * 1.8),
          velocity: new THREE.Vector3(),
        });
      }
      credits(scaleQty(overclock ? 14 : 7, quality) * 3);
      break;
    }
    case 'armory':
      receipt.fallback = !player.weaponSlots?.some((slot) => canLevelUp(slot.weaponId, slot.level));
      if (receipt.fallback) spawnChest(scene, x, z, 'epic');
      break;
    case 'bank':
      spawnChest(scene, x, z, overclock || quality >= 0.85 ? 'epic' : 'rare');
      credits(scaleQty(overclock ? 20 : 10, quality) * 4);
      break;
    case 'relay': {
      const duration = overclock ? 45 : 30;
      if (node.shrineKind === 'fire') player.fireTimer = duration;
      if (node.shrineKind === 'armor') player.armorTimer = duration;
      if (node.shrineKind === 'speed') player.speedTimer = duration;
      uiState.relaySlowTimer = overclock ? 12 : 8;
      break;
    }
    case 'substation':
      empBlast(
        scene,
        node.doorX,
        node.doorZ,
        overclock ? 65 : 45,
        overclock ? 140 : 80,
        player.connectionId,
      );
      break;
    case 'stashden':
      receipt.fallback = !!player.passiveSlots?.some((s) => s.passiveId === 'scavenger_chip');
      if (receipt.fallback) spawnChest(scene, x, z, 'epic');
      if (bonus >= 0.66) spawnChest(scene, x + 2.5, z + 2.5, 'epic');
      credits(scaleQty(Math.round((overclock ? 16 : 8) * (1 + bonus)), quality) * 4);
      break;
  }
  if (node.kind === 'armory' && !receipt.fallback)
    player.bonusUpgrades = (player.bonusUpgrades ?? 0) + (overclock ? 2 : 1);
  if (node.kind === 'stashden') player.scavengerEarned = true;
  if (
    !key &&
    qualifiesForRootkit(
      node.kind,
      receipt.security,
      trace,
      player.exploitSlots?.filter(Boolean).length ?? 0,
    )
  )
    player.rootkitBudget = Math.min(3, (player.rootkitBudget ?? 0) + 1);
  if (player.isLocalPlayer) applyBreachReward(receipt, node);
  else if (player.connectionId)
    netSendDirect(player.connectionId, 'reward', { kind: 'breach', receipt });
}

/** Personal progression is applied on exactly one client. A replayed receipt
 * cannot award extra levels or a second exploit. */
export function applyBreachReward(
  reward: Receipt,
  node = nodes.find((n) => n.id === reward?.nodeId),
) {
  const player = world.with('isLocalPlayer').first;
  if (!player || !node || !reward) return;
  if (uiState.isMultiplayer) {
    if (!Number.isSafeInteger(reward.version) || reward.version <= (received.get(node.id) ?? 0))
      return;
    received.set(node.id, reward.version);
    if (reward.key && !uiState.isHost) uiState.skeletonKeys = Math.max(0, uiState.skeletonKeys - 1);
  }
  pendingClaimNodeId = '';
  firstBreachDone = true;
  uiState.breachPrompt = null;
  playChestOpen();
  haptics.reward();
  switch (node.kind) {
    case 'depot':
      announce('DEPOT CRACKED — SUPPLIES DISPENSED');
      break;
    case 'bank':
      announce('DATA BANK DRAINED');
      break;
    case 'armory': {
      const first = reward.fallback ? null : upgradeRandomOwnedWeapon();
      const second = first && reward.overclock ? upgradeRandomOwnedWeapon() : null;
      announce(
        first
          ? 'ARMORY — ' + first + (second ? ' + ' + second : '') + ' UPGRADED'
          : 'ARMORY — EPIC CHEST RELEASED',
      );
      break;
    }
    case 'stashden':
      if (!reward.fallback && grantScavengerChip(player)) {
        recalculateStats(player);
        playLevelUp();
        announce('SCAVENGER CHIP ACQUIRED');
      } else announce('STASH DEN LOOTED');
      if (reward.bonus >= 0.66) announce('DEEP STACK BANKED — DOUBLE PAYOUT');
      break;
    case 'relay':
      if (node.shrineKind) grantShrineBuff(node.shrineKind, reward.overclock ? 45 : 30);
      break;
    case 'substation':
      announce('SUBSTATION EMP — GRID PURGED');
      break;
  }
  if (reward.key) return;
  const owned = (player.exploitSlots ?? []).filter(Boolean).length;
  if (!qualifiesForRootkit(node.kind, reward.security, reward.trace, owned)) return;
  const granted = tryGrantRootkit(player, node.kind, reward.overclock);
  if (!granted) return;
  announce('ROOTKIT ACQUIRED — ' + granted.name);
  playLevelUp();
  if (!uiState.exploitsRevealed) {
    uiState.exploitTutorial = {
      name: granted.name,
      icon: granted.icon,
      desc: granted.desc,
      tag: formatBehaviourTag(granted),
      rarity: granted.rarity ?? 'rare',
    };
  }
}

function spawnTracer(node: BreachNode): void {
  if (!sceneRef) return;
  const tracer = spawnEnemy(
    sceneRef,
    node.doorX + node.dirX * 4,
    node.doorZ + node.dirZ * 4,
    EnemyType.WARDEN,
  );
  tracer.moveSpeed = (tracer.moveSpeed ?? 1.5) * 2.2;
  if (tracer.health) {
    tracer.health.max = Math.round(tracer.health.max * 1.4);
    tracer.health.current = tracer.health.max;
  }
  tracer.baseColor = 0xff2244;
  announce('ICE TRACER DEPLOYED — RUN');
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function scaleQty(base: number, quality: number): number {
  return Math.max(1, Math.round(base * (0.6 + quality)));
}

const empRings = [
  { outer: 0.2, life: 0.55, geometry: new THREE.RingGeometry(0.18, 0.2, 32) },
  { outer: 0.15, life: 0.75, geometry: new THREE.RingGeometry(0.13, 0.15, 32) },
] as const;

function empBlast(
  scene: THREE.Scene,
  x: number,
  z: number,
  radius: number,
  damage: number,
  ownerId?: string,
): void {
  // Expanding shock rings (same primitive as the LOGIC BOMB pickup)
  for (const { outer, life, geometry } of empRings) {
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x9dff57,
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(geometry, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, 0.3, z);
    scene.add(ring);
    world.add({
      isParticle: true,
      position: ring.position,
      velocity: new THREE.Vector3(),
      transform: ring,
      lifeTimer: 0,
      maxLife: life,
      ringGrow: radius / outer - 1,
    });
  }

  for (const enemy of [...world.with('isEnemy', 'position', 'health')]) {
    if (!enemy.health || enemy.isICE || enemy.health.current <= 0) continue;
    const dx = enemy.position.x - x;
    const dz = enemy.position.z - z;
    if (dx * dx + dz * dz > radius * radius) continue;
    creditDamage(ownerOf(ownerId), Math.min(damage, enemy.health.current));
    enemy.health.current -= damage;
    enemy.stunTimer = 2.0;
    enemy.hitFlashTimer = 0.15;
    if (enemy.health.current <= 0 && !enemy.isBoss)
      handleEnemyDeath(enemy, scene, '', 0x9dff57, ownerId);
  }
}

// --- INPUT ---

function bindKeys(): void {
  if (keysBound || typeof window === 'undefined') return;
  keysBound = true;
  window.addEventListener('keydown', (e) => {
    if (
      e.defaultPrevented ||
      e.repeat ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      !controlsEnabled() ||
      !uiState.breachPrompt
    )
      return;
    if (
      e.target instanceof HTMLElement &&
      e.target.closest('input,select,textarea,[contenteditable=true]')
    )
      return;
    if (e.code === 'KeyE') startBreach(false);
    else if (e.code === 'KeyQ') startBreach(true);
    else if (e.code === 'KeyF') useSkeletonKey();
  });
}

/** Debug (?debug console): drive the breach flow from automated tests. */
if (DEBUG) {
  (window as unknown as { __breach: object }).__breach = {
    startBreach,
    resolveBreach,
    useSkeletonKey,
  };
}

// --- RESET ---

/**
 * Reset all breach system state for a no-reload restart.
 */
export function resetBreachSystem(): void {
  firstBreachDone = false;
  pendingClaimNodeId = '';
  currentVersion = 0;
  received.clear();
  for (const node of nodes) {
    node.claimedBy = node.claimedName = '';
    node.version = 0;
    node.claimOverclock = node.shield = node.claimSecurity = undefined;
    node.cooldown = 0;
    node.opened = false;
    setNodeReadyLook(node, true);
  }
  uiState.breach = null;
  uiState.breachPrompt = null;
  uiState.breachShield = 1;
  uiState.skeletonKeys = 0;
  uiState.relaySlowTimer = 0;
  // Dive halves: clear the sub-scene + shared dive flags so a no-reload
  // restart doesn't resurrect a stale dive on a fresh arena.
  resetBreachDiveSystem();
}

function tickPartyShields(dt: number) {
  // Only ever materialize the horde if someone is using a terminal. The same
  // pass counts pressure on all active claims, even when the host is diving.
  let active = false;
  for (const n of nodes)
    if (n.claimedBy) {
      active = true;
      n.pressure = 0;
    }
  if (!active) return;
  for (const enemy of world.with('isEnemy', 'position')) {
    if (enemy.isICE) continue;
    for (const n of nodes) {
      if (!n.claimedBy || (n.pressure ?? 0) >= 8) continue;
      if ((n.doorX - enemy.position.x) ** 2 + (n.doorZ - enemy.position.z) ** 2 < 81)
        n.pressure = (n.pressure ?? 0) + 1;
    }
  }
  for (const n of nodes) {
    if (!n.claimedBy) continue;
    const p = ownerOf(n.claimedBy);
    if (!p || p.away || !p.health || p.health.current <= 0) {
      release(n, COOLDOWN_ABORT);
      continue;
    }
    const inDive = p.isLocalPlayer ? !!uiState.dive : p.breachPhase === 'dive';
    const near = n.pressure ?? 0;
    n.shield = clamp01(
      (p.breachShield ?? n.shield ?? 1) + dt * (near ? -near * (inDive ? 0.005 : 0.01) : 0.08),
    );
    p.breachShield = n.shield;
    p.terminalId = n.id;
    p.isDiving = true;
    p.invulnTimer = Math.max(0.35, p.invulnTimer ?? 0);
    if (p.isLocalPlayer) uiState.breachShield = n.shield;
    if (n.shield <= 0) {
      const id = n.claimedBy;
      release(n, COOLDOWN_FAIL);
      if (p.isLocalPlayer) cancelBreach('BREACH SHIELD DOWN — EJECTED');
      else
        netSendDirect(id, 'breach-denied', {
          reason: 'BREACH SHIELD DOWN — EJECTED',
          ejected: true,
        });
    }
  }
}

export function cancelBreach(reason: string) {
  pendingClaimNodeId = '';
  if (uiState.dive) resetBreachDiveSystem();
  uiState.breach = null;
  uiState.breachPrompt = null;
  const me = world.with('isLocalPlayer').first;
  if (me) {
    me.isDiving = false;
    me.breachShield = me.terminalId = undefined;
  }
  if (reason) announce(reason);
}

/**
 * Per-frame breach tick: manage cooldowns, pulse ready rings, drive the
 * door prompt, and handle the defend-the-hacker shield in co-op.
 *
 * @param {number} dt - delta time since last frame in seconds
 * @param {THREE.Scene} scene - the Three.js scene for initial dressing setup
 * @returns {void}
 */
export function BreachSystem(dt: number, scene: THREE.Scene): void {
  if (!initialized) {
    initialized = true;
    sceneRef = scene;
    initDressing(scene);
    bindKeys();
  }

  if (uiState.relaySlowTimer > 0) uiState.relaySlowTimer -= dt;

  // Cooldowns + ready-ring pulse
  const now = performance.now() / 1000;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node.cooldown > 0) {
      node.cooldown -= dt;
      if (node.cooldown <= 0) setNodeReadyLook(node, true);
    } else if (node.ringMat && !node.opened && !node.claimedBy) {
      // Skip the per-frame pulse for BREACHED nodes — their ring is a
      // permanent red scar, not a "ready to jack in" beacon.
      node.ringMat.opacity = 0.35 + 0.18 * Math.sin(now * 3 + i * 1.7);
    }
  }

  if (uiState.isMultiplayer && uiState.isHost) tickPartyShields(dt);
  if (pendingClaimNodeId && performance.now() - pendingSince > 4500)
    netOnBreachDenied('TERMINAL UNAVAILABLE — TRY AGAIN');
  const player = world.with('isLocalPlayer', 'position', 'health').first;
  if (!player || !player.health || player.health.current <= 0) {
    uiState.breachPrompt = null;
    if (uiState.breach || uiState.dive) cancelBreach('CONNECTION LOST — OPERATOR DOWN');
    return;
  }
  if (uiState.breach || uiState.dive) {
    if (!uiState.isMultiplayer) player.invulnTimer = Math.max(player.invulnTimer ?? 0, 0.35);
    return;
  }
  if (player.isDiving && !player.terminalId) player.isDiving = false;
  if (pendingClaimNodeId || !controlsEnabled()) {
    uiState.breachPrompt = null;
    return;
  }

  // Door prompt: nearest ready node in range
  let best: BreachNode | null = null;
  let bestD = DOOR_RADIUS * DOOR_RADIUS;
  for (const node of nodes) {
    if (node.cooldown > 0 || node.claimedBy) continue;
    const dx = player.position.x - node.doorX;
    const dz = player.position.z - node.doorZ;
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      best = node;
    }
  }

  if (best) {
    const security = computeSecurity();
    const hasKey = uiState.skeletonKeys > 0;
    // Rootkits were undiscoverable partly because nothing ever said which
    // doors could hold one. The prompt now names it before you commit, using
    // the SAME predicate the grant runs so the door can never lie. (Trace is
    // unknowable before the dive, so it is asserted clean here — the promise
    // is "this vault can hold one", not "you have already earned it".)
    const owned = uiState.exploitSlots.filter(Boolean).length;
    const rootkit =
      ROOTKIT_KINDS.has(best.kind) &&
      owned < 3 &&
      qualifiesForRootkit(best.kind, security, 0, owned);
    const p = uiState.breachPrompt;
    if (
      !p ||
      p.nodeId !== best.id ||
      p.security !== security ||
      p.hasKey !== hasKey ||
      p.rootkit !== rootkit ||
      p.opened !== best.opened
    ) {
      uiState.breachPrompt = {
        nodeId: best.id,
        name: best.name,
        icon: best.icon,
        color: cssColor(best.color),
        security,
        hasKey,
        rootkit,
        opened: best.opened,
      };
    }
  } else if (uiState.breachPrompt) {
    uiState.breachPrompt = null;
  }
}
