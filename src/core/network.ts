import { LAUNCH_LIMIT, sameLaunch, waitingForSquad } from './net/launch';
import { FramePacker, unpackFrame } from './net/packedFrame';
import { FrameHistory } from './net/frameHistory';
import { decodePollFrame } from './net/pollFrame';
import { showConfirmedHits } from '../systems/ClientCombatFxSystem';
import { fireWeaponRemote } from '../systems/WeaponSystem';
import { sharePing, receivePing } from '../systems/SquadPing';
/** The party owns connectivity. The host owns gameplay and runs the same systems as solo. */
import type { Socket } from 'socket.io-client';
import { type Scene } from 'three';
import { world } from './world';
import { getLoadout } from './loadout';
import { uiState, showToast, announce } from './UIState.svelte';
import { setGameState } from './GameState';
import { resetRun } from './runReset';
import { finishRun } from '../systems/GameManager';
import { receiveChest } from '../systems/ChestSystem';
import { applyPickupLocal, bindPickupNet } from '../systems/PickupSystem';
import {
  applyBreachReward,
  cancelBreach,
  bindBreachNet,
  netApplyNodeStates,
  netHandleClaim,
  netHandleResolve,
  netOnBreachGranted,
  netOnBreachDenied,
  netReleaseNodesOf,
} from '../systems/BreachSystem';
import { recordVaultCracked } from './ProgressManager';
import { hitFeedback, activateOverload } from '../systems/CombatPlayers';
import { WEAPONS } from './WeaponRegistry';
import { needsFragments, sendRtc } from './rtc';
import {
  bindParty,
  emitParty,
  getHostId,
  getEpoch,
  getLocalConnectionId,
  isManagedRoom,
  inCurrentRun,
} from './net/party';
import {
  encodeSnapshot,
  decodeSnapshot,
  type SnapshotPlayer,
  type HostSnapshot,
} from './net/snapshot';
import { splitFrame } from './net/fragments';
import {
  adoptArena,
  applyArena,
  captureArena,
  relinquishArena,
  resetArenaNetwork,
  type ArenaSnapshot,
} from './net/arena';
import {
  acceptInput,
  applyPlayers,
  capturePlayers,
  clearPlayers,
  dropRemote,
  makeInput,
  remotePlayers,
  resetInputBuild,
  setPlayerPosition,
  spawnParty,
  updateAuthority,
  updateRoster,
  type Seat,
} from './net/players';

export {
  disconnectNetwork,
  hostRoom,
  joinRoom,
  startPartyGame,
  getServerBaseUrl,
  getSocket,
  isConnected,
  getLocalConnectionId,
  enterPartyFromUrl,
  setLobbyState,
  releaseReservation,
  returnPartyToLobby,
} from './net/party';
export { remotePlayers, NetSmoothingSystem, HostPlayerSmoothingSystem } from './net/players';

let scene: Scene | null = null;
// A warm RTC channel spans rematches. Its assembler must never confuse
// fragments from a new run with an older run's high sequence numbers.
let fragmentSerial = 0;
const history = new FrameHistory();
const packer = new FramePacker();
const variants = new Map<number, ArrayBuffer>();
const fragments = new Map<ArrayBuffer, ArrayBuffer[]>();
let hostSeq = 0,
  clientSeq = 0,
  seenSeq = 0,
  nextFullAt = 0,
  lastAt = 0;
let awaitingRestore = false;
let rejoinPick: unknown;
let synced = false;
const counts = ({ players, enemies, xp, chests, pickups, ep }: HostSnapshot) => ({
  players: players.length,
  enemies: enemies.length,
  xp: xp.length,
  chests: chests.length,
  pickups: pickups.length,
  ep: ep.length,
});
const empty = () => ({ players: 0, enemies: 0, xp: 0, chests: 0, pickups: 0, ep: 0 });
export const netDebug = {
  sent: 0,
  applied: 0,
  stale: 0,
  invalid: 0,
  lastSentBytes: 0,
  totalSentBytes: 0,
  plainBytes: 0,
  trafficBytes: 0,
  packedSent: 0,
  packedReceived: 0,
  deltaSent: 0,
  deltaReceived: 0,
  missingBase: 0,
  lastSent: empty(),
  lastApplied: empty(),
  lastGapMs: 0,
  maxGapMs: 0,
  relayFrames: 0,
  peerFrames: 0,
  dualFrames: 0,
};

export function setNetworkScene(value: Scene) {
  scene = value;
}
function resetTransport() {
  for (const p of remotePlayers.values()) p.netHits = undefined;
  history.clear();
  packer.clear();
  variants.clear();
  fragments.clear();
  hostSeq = clientSeq = seenSeq = nextFullAt = lastAt = 0;
  awaitingRestore = synced = false;
  rejoinPick = undefined;
  resetInputBuild();
}

let launchDeadline = 0;
function resumeLaunch() {
  launchDeadline = performance.now() + (uiState.launch?.seconds ?? 0) * 1000;
}

/** Until the last pick or timeout the pilots can move and ping, with all
 * waves, combat timers and menu shields held at their starting values. */
export function waitingForProtocols() {
  if (!uiState.launch) return false;
  if (!uiState.isHost) return true;
  let ready = uiState.activeProtocolId ? 1 : 0;
  let total = 1;
  for (const p of remotePlayers.values()) {
    if (p.away) continue;
    total++;
    if (p.protocolId) ready++;
  }
  const next = waitingForSquad(ready, total, (launchDeadline - performance.now()) / 1000);
  if (!sameLaunch(uiState.launch, next)) uiState.launch = next;
  if (!next) nextFullAt = 0;
  return !!next;
}

function start(players: Seat[], checkpoint?: ArrayBuffer, resumed = false, pick?: unknown) {
  if (!scene) return;
  clearPlayers();
  resetArenaNetwork();
  resetTransport();
  Object.assign(netDebug, {
    sent: 0,
    applied: 0,
    stale: 0,
    invalid: 0,
    lastSentBytes: 0,
    totalSentBytes: 0,
    plainBytes: 0,
    trafficBytes: 0,
    packedSent: 0,
    packedReceived: 0,
    deltaSent: 0,
    deltaReceived: 0,
    missingBase: 0,
    lastSent: empty(),
    lastApplied: empty(),
    lastGapMs: 0,
    maxGapMs: 0,
    relayFrames: 0,
    peerFrames: 0,
    dualFrames: 0,
  });
  setGameState('PLAYING');
  spawnParty(scene, players);
  uiState.launch =
    isManagedRoom() && !resumed ? waitingForSquad(0, players.length, LAUNCH_LIMIT) : null;
  const saved = checkpoint && decodeSnapshot(checkpoint);
  if (saved) {
    applyPlayers(saved.players, true, false, uiState.isHost ? pick : undefined);
    applyArena(saved, scene, true);
    if (uiState.isHost) {
      hostSeq = saved.seq;
      adoptArena();
      // A private minigame cannot be restored from an arena checkpoint.
      netReleaseNodesOf(getLocalConnectionId() ?? '');
    }
  }
  resumeLaunch();
  // Always use a current full frame before a reloaded guest can overwrite
  // the host's copy of its gear, even if the last checkpoint was unavailable.
  awaitingRestore = resumed && !uiState.isHost;
  if (awaitingRestore) {
    rejoinPick = pick;
    uiState.networkRecovery = 'Restoring your fighter…';
  }
  if (saved) announce('RUN RESTORED');
}

function changeHost(hosting: boolean) {
  resetTransport();
  updateAuthority(hosting);
  if (hosting) {
    resumeLaunch();
    adoptArena();
    for (const [id, p] of remotePlayers) if (p.away) netReleaseNodesOf(id);
  } else relinquishArena();
}

function acceptSnapshot(data: unknown) {
  if (!scene || uiState.isHost || !inCurrentRun() || uiState.gameState === 'GAME_OVER') return;
  let state: ArenaSnapshot | null = null;
  let decoded: ArrayBuffer | ArrayBufferView | undefined;
  const binary = data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? data : null;
  if (binary) {
    const packet = unpackFrame(binary);
    if (!packet) {
      netDebug.invalid++;
      return;
    }
    if (packet !== binary) netDebug.packedReceived++;
    const frame = history.restore(packet);
    if (!frame) {
      netDebug.missingBase++;
      return;
    }
    if (frame !== packet) netDebug.deltaReceived++;
    decoded = frame;
    state = decodeSnapshot(frame);
  } else if (!isManagedRoom()) {
    // Old signaling servers also serve the previous JSON build. Validate a
    // legacy frame through the same limits and type catalogue before use.
    try {
      state = decodeSnapshot(encodeSnapshot(data as HostSnapshot));
    } catch {
      state = null;
    }
  }
  if (!state) {
    netDebug.invalid++;
    return;
  }
  if (state.seq <= seenSeq || (state.epoch !== undefined && state.epoch !== getEpoch())) {
    netDebug.stale++;
    return;
  }
  seenSeq = state.seq;
  const now = performance.now();
  if (lastAt) {
    netDebug.lastGapMs = now - lastAt;
    netDebug.maxGapMs = Math.max(netDebug.maxGapMs, netDebug.lastGapMs);
  }
  lastAt = now;
  const restoring = awaitingRestore;
  if (restoring) {
    const row = state.players.find((p) => p.c === getLocalConnectionId());
    if (!row?.build) return;
    awaitingRestore = false;
    uiState.networkRecovery = '';
  }
  applyPlayers(state.players, restoring, false, rejoinPick);
  rejoinPick = undefined;
  applyArena(state, scene, false);
  if (!restoring && !uiState.dive && uiState.gameState === 'PLAYING') {
    const hits = state.players.find((p) => p.c === uiState.peerId)?.hits;
    if (hits) showConfirmedHits(hits);
  }
  if (state.players.every((p) => !!p.build)) {
    synced = true;
    if (decoded && isManagedRoom()) history.remember(state, decoded);
  }
  netDebug.applied++;
  netDebug.lastApplied = counts(state);
}

export function sendHostUpdate() {
  if (!uiState.isHost || !inCurrentRun() || uiState.gameState === 'GAME_OVER') return;
  const now = performance.now();
  const full = now >= nextFullAt;
  if (full) nextFullAt = now + 950;
  const state = captureArena(++hostSeq, getEpoch(), capturePlayers(full), full);
  for (const row of state.players) {
    const guest = remotePlayers.get(row.c);
    if (!guest?.netHits) continue;
    if (!guest.away) row.hits = guest.netHits;
    guest.netHits = undefined;
  }
  const managed = isManagedRoom();
  const frame = encodeSnapshot(state);
  if (managed && full) history.remember(state, frame);
  const legacy = managed ? '' : JSON.stringify({ t: 'hu', d: state });
  const targets: string[] = [];
  let relay: ArrayBuffer | undefined;
  // Only compress after the recipient advertises support. Stored server
  // checkpoints remain ordinary GFS for cold recovery and older clients.
  let packRelay = managed && !full;
  packer.beginFrame();
  variants.clear();
  fragments.clear();
  for (const [id, p] of remotePlayers) {
    if (p.away) continue;
    const raw = managed && !full ? history.forPeer(p.netBase, frame, variants) : frame;
    const packet = managed && p.netPacked ? packer.pack(raw) : raw;
    let outgoing: string | ArrayBuffer | ArrayBuffer[] = managed ? packet : legacy;
    if (managed && needsFragments(id, packet.byteLength)) {
      let parts = fragments.get(packet);
      if (!parts) {
        parts = splitFrame(packet, ++fragmentSerial);
        fragments.set(packet, parts);
      }
      outgoing = parts;
    }
    const route = sendRtc(id, outgoing, managed);
    if (route === 'relay' || route === 'both') {
      targets.push(id);
      // One server upload covers every relay guest. Send an ordinary packet
      // when their acknowledgements differ, so nobody waits for a peer.
      relay = !relay || relay === raw ? raw : frame;
      if (!p.netPacked) packRelay = false;
    }
    if (route === 'peer' || route === 'both') {
      if (route === 'both') netDebug.dualFrames++;
      else netDebug.peerFrames++;
      netDebug.plainBytes += frame.byteLength;
      netDebug.trafficBytes += packet.byteLength;
      if (raw !== frame) netDebug.deltaSent++;
      if (packet !== raw) netDebug.packedSent++;
    }
  }
  if (targets.length && relay) {
    const checkpoint = managed && full;
    const packet = packRelay ? packer.pack(relay) : relay;
    emitParty('host-update', { state: managed ? packet : state, targets, checkpoint }, !checkpoint);
    netDebug.relayFrames += targets.length;
    netDebug.plainBytes += frame.byteLength;
    netDebug.trafficBytes += packet.byteLength;
    if (packet !== relay) netDebug.packedSent++;
    if (relay !== frame) netDebug.deltaSent++;
  } else if (managed && full) {
    emitParty('host-checkpoint', { state: frame });
    netDebug.plainBytes += frame.byteLength;
    netDebug.trafficBytes += frame.byteLength;
  }
  netDebug.sent++;
  netDebug.lastSent = counts(state);
  netDebug.lastSentBytes = managed ? frame.byteLength : legacy.length;
  netDebug.totalSentBytes += netDebug.lastSentBytes;
}

export function sendClientUpdate() {
  if (uiState.isHost || !inCurrentRun() || awaitingRestore || uiState.gameState === 'GAME_OVER')
    return;
  const me = world.with('isLocalPlayer').first;
  if (!me) return;
  const input = makeInput(me, ++clientSeq, performance.now());
  const managed = isManagedRoom();
  if (managed) input.zip = 1;
  if (history.acknowledged) input.base = history.acknowledged;
  const state = managed
    ? input
    : {
        ...input,
        name: uiState.playerName,
        character: me.character,
        weaponSlots: me.weaponSlots,
        stats: me.stats,
        healthMax: me.health?.max,
        level: me.level,
        score: me.score,
      };
  const route = sendRtc(getHostId(), JSON.stringify({ t: 'cu', d: state }), managed);
  if (route === 'both') netDebug.dualFrames++;
  if (route === 'relay' || route === 'both') emitParty('client-update', { state }, true);
}

function receiveResult(victory: boolean, data: unknown) {
  if (uiState.gameState === 'GAME_OVER') return;
  const result = data as { players?: SnapshotPlayer[]; time?: number } | undefined;
  if (Array.isArray(result?.players)) applyPlayers(result.players, false, true);
  if (typeof result?.time === 'number') uiState.gameTime = result.time;
  finishRun(victory);
}

function onSocket(socket: Socket) {
  socket.on('client-state-update', ({ playerId, state, epoch }) => {
    if (uiState.isHost && inCurrentRun(epoch)) acceptInput(playerId, state);
  });
  socket.on('host-state-update', ({ state, epoch }) => {
    if (inCurrentRun(epoch))
      acceptSnapshot(typeof state === 'string' ? decodePollFrame(state) : state);
  });
  socket.on('remote-shoot', ({ connectionId, weaponId, dir, epoch }) => {
    if (!scene || uiState.isHost || !inCurrentRun(epoch) || !Object.hasOwn(WEAPONS, weaponId))
      return;
    const shooter = remotePlayers.get(connectionId);
    if (!shooter || shooter.away || !Number.isFinite(dir?.x) || !Number.isFinite(dir?.z)) return;
    fireWeaponRemote(scene, shooter, weaponId, dir);
  });
  socket.on('client-request', ({ fromId, reqType, data, epoch }) => {
    const player = remotePlayers.get(fromId);
    if (!uiState.isHost || !inCurrentRun(epoch) || !player || player.away || !data) return;
    switch (reqType) {
      case 'breach-claim':
        netHandleClaim(
          fromId,
          player.playerName || 'PLAYER',
          data.nodeId,
          data.overclock === true,
          data.key === true,
        );
        break;
      case 'breach-resolve':
        netHandleResolve(fromId, data);
        break;
      case 'squad-ping':
        sharePing(player);
        break;
      case 'overload':
        activateOverload(player);
        break;
    }
  });
  socket.on('game-event', ({ eventType, data = {}, epoch }) => {
    if (!inCurrentRun(epoch) || uiState.isHost || uiState.gameState === 'GAME_OVER') return;
    switch (eventType) {
      case 'game-over':
      case 'victory':
        receiveResult(eventType === 'victory', data);
        break;
      case 'squad-ping':
        receivePing(data);
        break;
      case 'breach-nodes':
        netApplyNodeStates(data.nodes);
        break;
      case 'breach-granted':
        netOnBreachGranted(data.nodeId, data.security ?? 1, data.version);
        break;
      case 'breach-denied':
        if (data.ejected) cancelBreach(data.reason);
        else netOnBreachDenied(data.reason ?? '');
        break;
      case 'pickup-collect':
        applyPickupLocal(data.type ?? 'medkit', scene);
        break;
      case 'credits':
        if (!isManagedRoom()) uiState.creditsCollected += Math.max(0, Math.round(data.n ?? 0));
        break;
      case 'chest-opened':
        receiveChest(data);
        break;
      case 'chest-toast':
        if (data.name && data.connectionId !== getLocalConnectionId())
          showToast(data.name + ' opened a ' + (data.rarity || 'supply') + ' chest');
        break;
      case 'position-correction': {
        const p = world.with('isLocalPlayer').first;
        if (p && Number.isFinite(data.x) && Number.isFinite(data.z))
          setPlayerPosition(p, data.x, data.z);
        break;
      }
      case 'reward':
        if (data.kind === 'breach') applyBreachReward(data.receipt);
        if (data.kind === 'vault') {
          recordVaultCracked();
          announce('VAULT CRACKED');
        }
        break;
      case 'player-hit': {
        const me = world.with('isLocalPlayer').first;
        if (me)
          hitFeedback(
            me,
            Number(data.d) || 1,
            Number(data.kx) || 0,
            Number(data.kz) || 0,
            Number(data.ks) || 0,
            data.saved === true,
          );
        break;
      }
      case 'player-down':
        if (data.name && data.connectionId !== getLocalConnectionId())
          announce(data.name + ' IS DOWN');
        break;
      case 'player-revived':
        if (data.name) announce(data.name + ' REVIVED');
        break;
    }
  });
}

export function broadcastShoot(projectileData: {
  weaponId: string;
  ownerId: number;
  dir: { x: number; z: number };
}) {
  if (inCurrentRun())
    emitParty(
      'shoot-event',
      { projectileData: { ...projectileData, connectionId: getLocalConnectionId() } },
      true,
    );
}
export function broadcastGameEvent(eventType: string, data: unknown = {}) {
  if (uiState.isHost) emitParty('sync-game-event', { eventType, data });
}
export function sendDirectEvent(targetId: string, eventType: string, data: unknown = {}) {
  if (uiState.isHost) emitParty('direct-event', { targetId, eventType, data });
}
export function sendClientRequest(reqType: string, data: unknown = {}) {
  if (!uiState.isHost) emitParty('client-request', { reqType, data });
}

bindParty({
  onSocket,
  restoring: () => awaitingRestore,
  currentBuild() {
    const me = world.with('isLocalPlayer').first;
    return me?.spentUpgrades ? getLoadout(me) : undefined;
  },
  synced: () => synced && !awaitingRestore,
  onDisconnect() {
    if (!uiState.isHost && (uiState.breach || uiState.dive)) cancelBreach('TERMINAL DISCONNECTED');
  },
  onSession(id) {
    history.clear();
    const me = world.with('isLocalPlayer').first;
    if (me) me.connectionId = id;
    resetInputBuild();
    nextFullAt = 0;
    seenSeq = lastAt = 0;
  },
  onRoster: updateRoster,
  onStart: start,
  onEnd: receiveResult,
  onChangeHost: changeHost,
  onReturn() {
    clearPlayers();
    resetTransport();
    resetArenaNetwork();
    resetRun(true);
  },
  onLeave() {
    clearPlayers();
    resetTransport();
    resetArenaNetwork();
    const me = world.with('isLocalPlayer').first;
    if (me) me.connectionId = 'local';
  },
  onPeerLeft(id) {
    const player = remotePlayers.get(id);
    if (player?.playerName) showToast(player.playerName + ' left the party');
    if (uiState.isHost) netReleaseNodesOf(id);
    dropRemote(id);
  },
  onPeerBack(id) {
    const p = remotePlayers.get(id);
    if (p) {
      if (uiState.isHost) netReleaseNodesOf(id);
      p.netSeq = p.netBase = 0;
      p.netPacked = undefined;
      p.netGrace = 2;
      p.netAt = undefined;
    }
    if (!uiState.isHost && id === getHostId()) {
      history.clear();
      seenSeq = 0;
      resetInputBuild();
    }
    nextFullAt = 0;
  },
  onRtc(type, data, id) {
    if (!inCurrentRun()) return;
    if (type === 'hu' && id === getHostId()) acceptSnapshot(data);
    else if (type === 'cu' && uiState.isHost) acceptInput(id, data);
  },
});

bindPickupNet((id, type) => sendDirectEvent(id, 'pickup-collect', { type }));
bindBreachNet({
  getLocalId: getLocalConnectionId,
  sendRequest: sendClientRequest,
  sendDirect: sendDirectEvent,
  broadcast: broadcastGameEvent,
});
