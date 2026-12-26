import type { ArenaId } from '../LevelData';
import { renderingSuspended } from '../startup';
/** Room membership, invites and recovery. Gameplay is driven by the attached hooks. */
import { io, type Socket } from 'socket.io-client';
import { uiState, showToast, announce } from '../UIState.svelte';
import { closeRtc, closeRtcPeer, initRtc, loadIceServers } from '../rtc';
import { decodePollFrame, encodePollFrame } from './pollFrame';
import { PROTOCOL_VERSION, REJOIN_MS, ROOM_PATTERN } from '../../../shared/protocol.js';

type Seat = (typeof uiState.lobby.players)[number];
interface Lobby {
  roomCode: string;
  players: Seat[];
  started: boolean;
  ended?: boolean;
  corruption?: number;
  arena?: ArenaId;
  protocol?: number;
  epoch?: number;
}
interface Ticket {
  roomCode: string;
  seatId: string;
  token: string;
  reloadKey?: string;
  pick?: { epoch: number; character: string; build: unknown };
  origin: string;
  until: number;
}
interface Welcome extends Partial<Ticket> {
  roomCode: string;
  hostId?: string;
  protocol?: number;
  pollFrame?: number;
}
interface Resume extends Welcome {
  lobby: Lobby;
  checkpoint?: ArrayBuffer | string;
  result?: { eventType: string; data: unknown };
}
interface Hooks {
  onSocket: (socket: Socket) => void;
  onSession: (localId: string) => void;
  onDisconnect: () => void;
  restoring: () => boolean;
  currentBuild: () => unknown;
  synced: () => boolean;
  onRoster: (players: Seat[]) => void;
  onStart: (players: Seat[], checkpoint?: ArrayBuffer, resumed?: boolean, pick?: unknown) => void;
  onEnd: (victory: boolean, data: unknown) => void;
  onChangeHost: (hosting: boolean) => void;
  onReturn: () => void;
  onLeave: () => void;
  onPeerLeft: (id: string) => void;
  onPeerBack: (id: string) => void;
  onRtc: Parameters<typeof initRtc>[4];
}

const TICKET_KEY = 'geo_party_v2';
let socket: Socket | null = null;
let ticket: Ticket | null = null;
let reloadKey: string | undefined;
let inlinePollFrames = false;
let hooks: Hooks;
let hostId = '';
let epoch = 0;
let soloCorruption: number | undefined;
let soloArena: ArenaId | undefined;
let heartbeat: ReturnType<typeof setInterval> | undefined;
let connectTimer: ReturnType<typeof setTimeout> | undefined;
let savedAt = 0;
let lastPongAt = 0;
let initialCommand: 'host' | 'join' | 'resume' = 'host';
let requestedCode = '';
// Sleeping game services can take nearly a minute to accept a first
// connection. Once joined, the server's seat reservation sets the deadline.
const FIRST_CONNECTION_MS = 75000;

export function bindParty(h: Hooks) {
  hooks = h;
}
export function getSocket() {
  return socket;
}
export function getLocalConnectionId() {
  return uiState.peerId || socket?.id;
}
export function getHostId() {
  return hostId;
}
export function getEpoch() {
  return epoch;
}
export function isConnected() {
  return !!socket?.connected && uiState.networkStatus !== 'reconnecting';
}
export function isManagedRoom() {
  return !!ticket;
}
export function inCurrentRun(value?: number) {
  return isConnected() && uiState.lobby.started && (value === undefined || value === epoch);
}

/** Signaling and scores share an origin. Never forward a resume token to a new endpoint. */
export function getServerBaseUrl() {
  const configured = uiState.customServerUrl.trim() || import.meta.env.VITE_SIGNALING_SERVER_URL;
  const { hostname, origin } = window.location;
  const local = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
  const base = configured || (local ? 'http://' + hostname + ':3001' : origin);
  const url = new URL(base);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    (location.protocol === 'https:' && url.protocol !== 'https:')
  )
    throw new Error('Enter a valid HTTPS server address.');
  return url.origin;
}

// Input and regular world snapshots become obsolete as soon as a new one
// exists. Keep a single pending update on a slow link, never an input backlog.
type PendingFrame = {
  engine: Socket['io']['engine'];
  roomCode: string;
  run: number;
  name: string;
  payload: object;
};
const queued = new WeakMap<Socket, PendingFrame>();
function packetFor(engine: PendingFrame['engine'], name: string, data: object) {
  if (
    inlinePollFrames &&
    (name === 'host-update' || name === 'host-checkpoint') &&
    engine.transport.name === 'polling' &&
    'state' in data &&
    data.state instanceof ArrayBuffer
  )
    return { ...data, state: encodePollFrame(data.state) };
  return data;
}
export function emitParty(name: string, data: object = {}, volatile = false) {
  const client = socket;
  if (!client?.connected || !uiState.roomCode || uiState.networkStatus === 'reconnecting') return;
  const roomCode = uiState.roomCode;
  const payload = { roomCode, epoch, ...data };
  const frame = name === 'host-update' || name === 'client-update';
  const engine = client.io.engine;
  if (frame && volatile && !engine.transport.writable) {
    const current = queued.get(client);
    if (
      current &&
      current.engine === engine &&
      current.roomCode === roomCode &&
      current.run === epoch
    ) {
      current.name = name;
      current.payload = payload;
      return;
    }
    const pending = { engine, roomCode, run: epoch, name, payload };
    queued.set(client, pending);
    engine.once('drain', () => {
      // A superseded writer can drain after the next room or run has begun.
      if (queued.get(client) !== pending) return;
      queued.delete(client);
      if (
        socket === client &&
        client.io.engine === engine &&
        uiState.roomCode === roomCode &&
        inCurrentRun(pending.run)
      )
        client.volatile.emit(pending.name, packetFor(engine, pending.name, pending.payload));
    });
    return;
  }
  if (frame) queued.delete(client);
  (volatile ? client.volatile : client).emit(name, packetFor(engine, name, payload));
}
function storeTicket(departingKey?: string, pick?: Ticket['pick']) {
  try {
    if (!ticket) sessionStorage.removeItem(TICKET_KEY);
    else {
      savedAt = Date.now();
      ticket.until = savedAt + REJOIN_MS;
      sessionStorage.setItem(
        TICKET_KEY,
        JSON.stringify({ ...ticket, reloadKey: departingKey, pick }),
      );
    }
  } catch {
    /* In-memory reconnect still works when storage is disabled. */
  }
}
// A duplicate tab copies sessionStorage. Keep the extra proof in memory
// until the browser discards this document, never on a tab switch or bfcache.
function rememberDeparture(event: PageTransitionEvent) {
  if (event.persisted || !ticket || !isConnected() || uiState.gameState === 'GAME_OVER') return;
  const build = uiState.lobby.started && !hooks.restoring() && hooks.currentBuild();
  storeTicket(
    reloadKey,
    build ? { epoch, character: uiState.selectedCharacter, build } : undefined,
  );
}
function remember(data: Welcome) {
  if (socket) queued.delete(socket);
  reloadKey = data.reloadKey;
  inlinePollFrames = data.pollFrame === 1 && !!data.token;
  uiState.peerId = data.seatId || socket?.id || '';
  uiState.roomCode = data.roomCode;
  uiState.isMultiplayer = true;
  uiState.isHost = uiState.peerId === data.hostId || (!data.hostId && initialCommand === 'host');
  ticket =
    data.token && data.seatId
      ? {
          token: data.token,
          seatId: data.seatId,
          roomCode: data.roomCode,
          origin: getServerBaseUrl(),
          until: 0,
        }
      : null;
  uiState.canRematch = !!ticket;
  // Settling a run clears the saved ticket so a reload can't replay the result
  // and pay twice. A reconnect on the scoreboard must not bring it back.
  if (uiState.gameState !== 'GAME_OVER') storeTicket();
  else if (ticket) ticket.until = Date.now() + REJOIN_MS;
  clearTimeout(connectTimer);
  uiState.networkError = '';
  uiState.networkRecovery = '';
  uiState.networkStatus = 'in_lobby';
  uiState.joiningCode = '';
  uiState.rejoinSeconds = 0;
  hooks.onSession(uiState.peerId);
  void loadIceServers(getServerBaseUrl(), !!ticket);
  beat();
}
function beat() {
  if (uiState.networkStatus === 'reconnecting' && ticket) {
    uiState.rejoinSeconds = Math.max(0, Math.ceil((ticket.until - Date.now()) / 1000));
    return;
  }
  if (!isConnected() || !socket || !uiState.roomCode) return;
  if (ticket) {
    if (uiState.gameState !== 'GAME_OVER' && (!savedAt || Date.now() - savedAt > 10000))
      storeTicket();
    emitParty('seat-live', {
      visible: !document.hidden && !renderingSuspended(),
      alive: uiState.health.current > 0,
      synced: hooks.synced(),
    });
    if (performance.now() - lastPongAt > 1900) emitParty('net-ping', { at: performance.now() });
  }
}
function applyRoster(data: Lobby) {
  if (!socket || !Array.isArray(data.players) || data.roomCode !== uiState.roomCode) return;
  if (data.epoch !== undefined && data.epoch < epoch) return;
  const me = data.players.find((p) => p.connectionId === uiState.peerId);
  const host = data.players.find((p) => p.isHost);
  if (!me || !host) return;
  epoch = data.epoch ?? epoch;
  hostId = host.connectionId;
  uiState.isHost = me.isHost;
  uiState.selectedCharacter = me.character;
  soloArena ??= uiState.arenaId;
  uiState.arenaId = data.arena === 'data_core' ? 'data_core' : 'pit';
  if (data.corruption !== undefined) {
    soloCorruption ??= uiState.corruption;
    uiState.corruption = data.corruption;
  }
  uiState.lobby = { players: data.players, started: data.started };
  uiState.networkStatus = data.started ? 'connected' : 'in_lobby';
  uiState.networkRecovery =
    !data.started || data.ended
      ? ''
      : host.online === false
        ? 'Reconnecting to host…'
        : !me.isHost && hooks.restoring()
          ? 'Restoring your fighter…'
          : '';
  hooks.onRoster(data.players);
  // Legacy servers only route RTC after game start. Managed rooms negotiate
  // while the party picks characters, avoiding a relay round trip at spawn.
  if (!data.started && !ticket) return;
  const ids = me.isHost
    ? data.players.filter((p) => !p.isHost && p.online !== false).map((p) => p.connectionId)
    : host.online === false
      ? []
      : [hostId];
  initRtc(socket, uiState.roomCode, ids, me.isHost, hooks.onRtc);
}

function fail(message: string) {
  const wasPlaying = uiState.lobby.started && uiState.gameState !== 'GAME_OVER';
  const finished = uiState.gameState === 'GAME_OVER';
  disconnectNetwork();
  if (wasPlaying) hooks.onReturn();
  uiState.networkError = message;
  if (!finished) showToast(message);
}
function deadline(ms: number) {
  clearTimeout(connectTimer);
  connectTimer = setTimeout(
    () =>
      fail(
        ticket
          ? 'Could not rejoin the party. Check your connection.'
          : 'Party server is unavailable. Check your connection or try again.',
      ),
    ms,
  );
}
function open(command: 'host' | 'join' | 'resume', code = '', previous?: Ticket) {
  if (socket || !uiState.engineReady || uiState.gameState !== 'MENU') return;
  let url: string;
  try {
    url = getServerBaseUrl();
  } catch {
    fail('Enter a valid party server address. Use HTTPS on secure pages.');
    return;
  }
  initialCommand = command;
  requestedCode = code;
  uiState.joiningCode = code;
  ticket = previous ?? null;
  uiState.networkStatus = previous ? 'reconnecting' : 'connecting';
  uiState.networkError = '';
  // A reload can happen midway through an outage. Reuse the original
  // expiry so repeated connection attempts neither erase nor extend a seat.
  deadline(previous ? Math.max(1, previous.until - Date.now()) : FIRST_CONNECTION_MS);
  clearInterval(heartbeat);
  heartbeat = setInterval(beat, 1000);
  document.addEventListener('visibilitychange', beat);
  window.addEventListener('pagehide', rememberDeparture);
  beat();
  const client = io(url, {
    autoConnect: false,
    auth: { pollFrame: 1 },
    transports: ['websocket', 'polling'],
    tryAllTransports: true,
    timeout: 2300,
    reconnection: true,
    reconnectionDelay: 250,
    reconnectionDelayMax: 1800,
    randomizationFactor: 0.25,
    forceNew: true,
  });
  socket = client;
  function preferPolling() {
    // An explicit refusal triggers tryAllTransports. A silent proxy instead
    // times out the entire manager, which would retry WebSocket forever.
    // Start the next attempt on HTTP and allow a background upgrade.
    client.io.opts.transports = ['polling', 'websocket'];
    client.io.timeout(7000);
  }
  function resume() {
    if (
      client !== socket ||
      !client.connected ||
      !ticket ||
      uiState.networkStatus !== 'reconnecting'
    )
      return;
    client.emit('resume-room', {
      seatId: ticket.seatId,
      roomCode: ticket.roomCode,
      token: ticket.token,
      reloadKey: ticket.reloadKey,
      cold: uiState.gameState === 'MENU',
    });
  }
  client.on('resume-pending', () => setTimeout(resume, 650));
  client.on('connect', () => {
    if (client.io.engine.transport.name === 'polling') preferPolling();
    // Rejoin is explicit: a fresh Socket.IO id must never claim a new avatar.
    if (ticket) return resume();
    const config = {
      protocol: PROTOCOL_VERSION,
      character: uiState.selectedCharacter,
      name: uiState.playerName.trim(),
      corruption: uiState.corruption,
      arena: uiState.arenaId,
    };
    if (initialCommand === 'host') client.emit('host-create-room', config);
    else client.emit('client-join-room', { ...config, roomCode: requestedCode });
  });
  client.on('connect_error', (error) => {
    if (!client.active) fail('The party server refused the connection. Check the server address.');
    else if (error.message === 'timeout') preferPolling();
  });
  client.on('disconnect', () => {
    if (socket !== client) return;
    closeRtc();
    if (!ticket && uiState.roomCode) return fail('Connection lost. Please join the party again.');
    if (!ticket) return;
    if (uiState.networkStatus !== 'reconnecting') {
      hooks.onDisconnect();
      // Match the server's reservation even for a long cellular handoff.
      if (uiState.gameState !== 'GAME_OVER') storeTicket();
      else ticket.until = Date.now() + REJOIN_MS;
    }
    uiState.networkStatus = 'reconnecting';
    uiState.networkRecovery = 'Connection lost. Rejoining your party…';
    deadline(Math.max(1, ticket.until - Date.now()));
    beat();
    if (!client.active) client.connect();
  });
  client.on('room-created', remember);
  client.on('joined-room', remember);
  client.on('lobby-state', applyRoster);
  client.on('game-started', (data: Lobby) => {
    if (uiState.gameState !== 'MENU' || data.roomCode !== uiState.roomCode) return;
    applyRoster(data);
    storeTicket();
    hooks.onStart(data.players);
    beat();
  });
  client.on('player-left', ({ playerId }) => {
    closeRtcPeer(playerId);
    hooks.onPeerLeft(playerId);
  });
  client.on('player-returned', ({ playerId }) => {
    closeRtcPeer(playerId);
    hooks.onPeerBack(playerId);
  });
  client.on('host-changed', (lobby: Lobby) => {
    if (lobby.roomCode !== uiState.roomCode || (lobby.epoch ?? 0) <= epoch) return;
    const wasHost = uiState.isHost;
    closeRtc();
    applyRoster(lobby);
    if (lobby.started && !lobby.ended) {
      if (wasHost !== uiState.isHost) hooks.onChangeHost(uiState.isHost);
      else hooks.onPeerBack(hostId);
      announce(uiState.isHost ? 'YOU ARE HOST' : 'HOST TRANSFERRED');
    }
  });
  client.on('seat-resumed', (data: Resume) => {
    const { lobby, result } = data;
    const wasHost = uiState.isHost;
    const cold = uiState.gameState === 'MENU';
    const previous = ticket;
    remember({
      ...data,
      roomCode: lobby.roomCode,
      hostId: lobby.players.find((p) => p.isHost)?.connectionId,
    });
    applyRoster(lobby);
    if (lobby.started) {
      if (cold) {
        const checkpoint =
          typeof data.checkpoint === 'string' ? decodePollFrame(data.checkpoint) : data.checkpoint;
        // A promotion can advance the epoch once. A rematch crosses both
        // return-to-lobby and start, so old choices cannot follow a seat.
        const pick = previous?.pick;
        const sameRun =
          pick &&
          !lobby.ended &&
          !result &&
          previous.roomCode === lobby.roomCode &&
          previous.seatId === data.seatId &&
          previous.token === data.token &&
          pick.character === uiState.selectedCharacter &&
          (pick.epoch === epoch || pick.epoch + 1 === epoch);
        hooks.onStart(lobby.players, checkpoint, true, sameRun ? pick.build : undefined);
      } else if (wasHost !== uiState.isHost && !lobby.ended) hooks.onChangeHost(uiState.isHost);
      if (result && uiState.gameState !== 'GAME_OVER')
        hooks.onEnd(result.eventType === 'victory', result.data);
    } else if (!cold) hooks.onReturn();
    if (!cold && uiState.gameState !== 'GAME_OVER') announce('PARTY RECONNECTED');
    beat();
  });
  client.on('party-returned', (lobby: Lobby) => {
    if (lobby.roomCode !== uiState.roomCode) return;
    closeRtc();
    hooks.onReturn();
    storeTicket();
    applyRoster(lobby);
  });
  client.on('net-pong', ({ at }) => {
    lastPongAt = performance.now();
    uiState.relayRtt = Math.max(0, Math.round(lastPongAt - at));
    if (uiState.netTransport === 'relay') uiState.netRtt = uiState.relayRtt;
  });
  client.on('start-rejected', ({ message }) => showToast(message || 'Cannot start yet.'));
  client.on('join-error', ({ message }) => fail(message || 'Could not join that lobby.'));
  client.on('host-disconnected', () => fail('Host disconnected. The party has closed.'));
  hooks.onSocket(client);
  client.connect();
}
export function hostRoom() {
  open('host');
}
export function joinRoom(value: string) {
  const code = value.trim().toUpperCase();
  if (!ROOM_PATTERN.test(code)) {
    uiState.networkError = 'Enter a four-character room code.';
    showToast(uiState.networkError);
    return;
  }
  open('join', code);
}
export function setLobbyState(update: { ready?: boolean; character?: string; name?: string }) {
  if (uiState.networkStatus === 'in_lobby') emitParty('lobby-set', update);
}
export function releaseReservation(connectionId: string, reservation: number) {
  if (!uiState.isHost || uiState.networkStatus !== 'in_lobby' || !ticket) return;
  const seat = uiState.lobby.players.find((p) => p.connectionId === connectionId);
  if (!seat || seat.isHost || seat.online !== false || seat.reservation !== reservation) return;
  emitParty('release-reservation', { targetId: connectionId, reservation });
}
export function startPartyGame() {
  if (uiState.isHost && uiState.engineReady && uiState.networkStatus === 'in_lobby')
    emitParty('start-game');
}
export function returnPartyToLobby() {
  if (uiState.canRematch && uiState.isHost && uiState.gameState === 'GAME_OVER')
    emitParty('return-lobby');
}

/** One-shot invite URL and per-tab resume ticket. No credentials in the invite. */
export function enterPartyFromUrl() {
  const url = new URL(location.href);
  const code = url.searchParams.get('join')?.trim().toUpperCase();
  if (url.searchParams.has('join')) {
    url.searchParams.delete('join');
    history.replaceState(history.state, '', url);
  }
  try {
    const saved: Ticket = JSON.parse(sessionStorage.getItem(TICKET_KEY) ?? 'null');
    if (
      saved &&
      (!code || saved.roomCode === code) &&
      saved.until > Date.now() &&
      saved.origin === getServerBaseUrl() &&
      typeof saved.token === 'string' &&
      ROOM_PATTERN.test(saved.roomCode)
    ) {
      open('resume', saved.roomCode, saved);
      return;
    }
  } catch {
    /* No storage: a normal invite still works. */
  }
  if (code) joinRoom(code);
}

export function clearResumeTicket() {
  try {
    sessionStorage.removeItem(TICKET_KEY);
  } catch {
    /* unavailable */
  }
  savedAt = Date.now();
}

/** Deliberate exit is immediate; only transport failures keep a reservation. */
export function disconnectNetwork() {
  if (socket?.connected && ticket) emitParty('leave-room');
  const old = socket;
  socket = null;
  old?.removeAllListeners();
  old?.disconnect();
  clearTimeout(connectTimer);
  clearInterval(heartbeat);
  document.removeEventListener('visibilitychange', beat);
  window.removeEventListener('pagehide', rememberDeparture);
  reloadKey = undefined;
  inlinePollFrames = false;
  closeRtc();
  ticket = null;
  storeTicket();
  hostId = '';
  epoch = 0;
  hooks.onLeave();
  if (soloCorruption !== undefined) uiState.corruption = soloCorruption;
  soloCorruption = undefined;
  if (soloArena) uiState.arenaId = soloArena;
  soloArena = undefined;
  uiState.networkStatus = 'disconnected';
  uiState.joiningCode = '';
  uiState.isMultiplayer = uiState.isHost = uiState.canRematch = false;
  uiState.networkRecovery = uiState.networkError = uiState.roomCode = uiState.peerId = '';
  uiState.rejoinSeconds = 0;
  uiState.netRtt = uiState.relayRtt = -1;
  uiState.party = [];
  uiState.lobby = { players: [], started: false };
}
