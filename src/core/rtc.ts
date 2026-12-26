/** Host-star WebRTC for perishable state. Reliable decisions stay on Socket.IO. */
import type { Socket } from 'socket.io-client';
import { uiState } from './UIState.svelte';
import { FrameAssembler } from './net/fragments';
import { MAX_INPUT_BYTES, MAX_SNAPSHOT_BYTES } from '../../shared/protocol.js';

type Handler = (type: 'hu' | 'cu', data: unknown, fromId: string) => void;
interface Link {
  pc: RTCPeerConnection;
  state: RTCDataChannel;
  candidates: RTCIceCandidateInit[];
  assembler: FrameAssembler;
  rtt: number;
  lastPingAck: number;
  saturatedAt: number;
  relayed: boolean;
  aliveAt: number;
  gameAt: number;
  confirmedAt: number;
  sentAt: number;
  probeAt: number;
  pingAt: number;
  requestedAt: number;
  coverUntil: number;
  stalledAt: number;
  startedAt: number;
  generation: number;
  timer: ReturnType<typeof setInterval>;
}

interface Signal {
  fromId: string;
  data: {
    sdp?: RTCSessionDescriptionInit;
    candidate?: RTCIceCandidateInit;
    generation?: number;
    restart?: boolean;
  };
}

const peers = new Map<string, Link>();
const DIRECT_BUFFER_LIMIT = 64 * 1024;
let signalSocket: Socket | null = null;
let roomCode = '';
let allowed = new Set<string>();
let offerer = false;
let messageHandler: Handler | null = null;
let generation = 0;
let iceServers: RTCIceServer[] = [];
let iceRevision = 0;
const STUN: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
];

// Initial direct candidates are gathered while players are in the lobby.
// A managed TURN deployment issues short-lived credentials from the relay.
export async function loadIceServers(base: string, managed: boolean) {
  iceServers = STUN;
  const revision = ++iceRevision;
  if (!managed) return;
  try {
    const response = await fetch(base + '/ice', {
      signal: AbortSignal.timeout(3500),
      cache: 'no-store',
    });
    if (!response.ok) return;
    const body = await response.json();
    if (revision !== iceRevision) return;
    const server = body?.iceServers?.[0];
    if (
      !Array.isArray(server?.urls) ||
      !server.urls.length ||
      !server.urls.every((v: unknown) => typeof v === 'string' && /^turns?:/.test(v)) ||
      typeof server.username !== 'string' ||
      typeof server.credential !== 'string'
    )
      return;
    iceServers = [...STUN, server];
    // A lobby can be ready before /ice. Preserve all established paths and
    // gather relay candidates promptly if a first attempt is still pending.
    for (const [id, link] of peers) {
      if (connected(link)) continue;
      if (offerer) void offer(id);
      else signal(id, { restart: true });
    }
  } catch {
    /* No TURN available. STUN and the socket relay remain usable. */
  }
}

function signal(targetId: string, data: Signal['data']) {
  if (signalSocket?.connected && allowed.has(targetId))
    signalSocket.emit('rtc-signal', { roomCode, targetId, data });
}

function connected(p: Link) {
  return (
    p.state.readyState === 'open' &&
    p.pc.connectionState !== 'failed' &&
    p.pc.connectionState !== 'closed' &&
    p.pc.connectionState !== 'disconnected'
  );
}

// An open SCTP channel does not guarantee bidirectional delivery. Require both
// incoming game packets and confirmation that our peer has seen a complete
// frame. Tiny pongs alone can succeed while large fragmented updates stall.
function usable(p: Link, now = performance.now()) {
  if (!connected(p)) return false;
  if (!p.sentAt || now - p.sentAt > 2000) return now - p.aliveAt < 4200;
  if (p.saturatedAt && now - p.saturatedAt > 110) return false;
  // Tolerate a burst of missing 20 Hz frames plus network delay, while
  // switching a healthy low-latency link to the relay within a few ticks.
  const tolerance = Math.min(1200, Math.max(255, p.rtt * 1.8 + 175));
  return now - p.gameAt < tolerance && now - p.confirmedAt < tolerance + 125;
}

function refreshUi() {
  let open = 0,
    worst = -1,
    relayed = false;
  for (const link of peers.values()) {
    if (!usable(link)) continue;
    open++;
    worst = Math.max(worst, link.rtt);
    relayed ||= link.relayed;
  }
  uiState.netTransport = !open ? 'relay' : open === allowed.size ? 'p2p' : 'mixed';
  uiState.netRelayed = relayed;
  uiState.netRtt = open === allowed.size && open ? worst : Math.max(worst, uiState.relayRtt);
}

async function inspectPair(id: string, link: Link) {
  try {
    const stats = await link.pc.getStats();
    if (peers.get(id) !== link) return;
    let selected = '';
    stats.forEach((r) => {
      if (r.type === 'transport' && r.selectedCandidatePairId) selected = r.selectedCandidatePairId;
    });
    const pair = stats.get(selected);
    if (!pair) return;
    link.relayed =
      stats.get(pair.localCandidateId)?.candidateType === 'relay' ||
      stats.get(pair.remoteCandidateId)?.candidateType === 'relay';
    refreshUi();
  } catch {
    /* Browser diagnostics are optional. */
  }
}

function sendString(link: Link, value: string) {
  if (link.state.readyState !== 'open') return false;
  try {
    link.state.send(value);
    return true;
  } catch {
    return false;
  }
}

function createPeer(id: string, version: number) {
  const pc = new RTCPeerConnection({ iceServers });
  const state = pc.createDataChannel('state', {
    negotiated: true,
    id: 0,
    ordered: false,
    maxRetransmits: 0,
  });
  state.binaryType = 'arraybuffer';
  const now = performance.now();
  const ping = () => {
    if (state.readyState !== 'open') return;
    const at = performance.now();
    const active = uiState.lobby.started && uiState.gameState !== 'GAME_OVER';
    if (at - link.pingAt < (active ? 100 : 1250)) return;
    link.pingAt = at;
    sendString(link, JSON.stringify({ t: '__ping', d: at }));
  };
  const link: Link = {
    pc,
    state,
    candidates: [],
    assembler: new FrameAssembler(),
    rtt: -1,
    lastPingAck: 0,
    saturatedAt: 0,
    relayed: false,
    aliveAt: now,
    gameAt: now,
    confirmedAt: now,
    sentAt: 0,
    probeAt: 0,
    pingAt: -Infinity,
    requestedAt: -Infinity,
    coverUntil: 0,
    startedAt: now,
    stalledAt: 0,
    generation: version,
    timer: setInterval(() => {
      if (peers.get(id) !== link) return;
      ping();
      if (usable(link)) link.stalledAt = 0;
      else if (!link.stalledAt) link.stalledAt = performance.now();
      else if (offerer && performance.now() - link.stalledAt > 12000) offer(id);
      refreshUi();
    }, 125),
  };
  peers.set(id, link);
  pc.onicecandidate = (e) => {
    if (e.candidate && peers.get(id) === link)
      signal(id, { candidate: e.candidate.toJSON(), generation: version });
  };
  pc.onconnectionstatechange = refreshUi;
  state.onopen = () => {
    if (peers.get(id) !== link) return;
    link.gameAt = link.confirmedAt = link.aliveAt = performance.now();
    ping();
    refreshUi();
    void inspectPair(id, link);
  };
  state.onclose = refreshUi;
  state.onerror = refreshUi;
  state.onmessage = (e) => {
    if (peers.get(id) !== link || !allowed.has(id)) return;
    const now = performance.now();
    if (e.data instanceof ArrayBuffer) {
      if (offerer) return;
      const data = link.assembler.receive(e.data, now);
      if (data) {
        link.gameAt = link.aliveAt = now;
        messageHandler?.('hu', data, id);
      }
      return;
    }
    if (
      typeof e.data !== 'string' ||
      e.data.length > (offerer ? MAX_INPUT_BYTES : MAX_SNAPSHOT_BYTES)
    )
      return;
    let msg;
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
    if (!msg) return;
    if (msg.t === '__ping' && Number.isFinite(msg.d)) {
      // A one-way interruption can leave this direction fully functional.
      // Respect a short request for backup without treating it as a frame.
      if (msg.stalled === true) link.coverUntil = now + 125;
      sendString(
        link,
        JSON.stringify({ t: '__pong', d: msg.d, age: Math.round(now - link.gameAt) }),
      );
    } else if (
      msg.t === '__pong' &&
      Number.isFinite(msg.d) &&
      msg.d <= now &&
      now - msg.d < 15000
    ) {
      link.aliveAt = now;
      // Use the sender's clock to estimate when the peer last observed data.
      // An out-of-order pong can never displace a newer acknowledgement.
      const age = Number.isFinite(msg.age) ? Math.max(0, msg.age) : 0;
      link.confirmedAt = Math.max(link.confirmedAt, msg.d - age);
      if (msg.d > link.lastPingAck) {
        link.lastPingAck = msg.d;
        const sample = now - msg.d;
        link.rtt = Math.round(link.rtt < 0 ? sample : 0.72 * link.rtt + 0.28 * sample);
      }
      refreshUi();
    } else if (msg.t === (offerer ? 'cu' : 'hu')) {
      link.gameAt = link.aliveAt = now;
      messageHandler?.(msg.t, msg.d, id);
    }
  };
  return link;
}

async function offer(id: string) {
  if (!allowed.has(id) || !offerer || typeof RTCPeerConnection === 'undefined') return;
  closeRtcPeer(id);
  try {
    const link = createPeer(id, ++generation);
    await link.pc.setLocalDescription(await link.pc.createOffer());
    if (peers.get(id) === link)
      signal(id, { sdp: link.pc.localDescription!, generation: link.generation });
  } catch {
    // Channel creation can throw in restricted browser contexts. Stay on relay.
    refreshUi();
  }
}

async function handleSignal({ fromId: id, data }: Signal) {
  if (!allowed.has(id) || !data || typeof RTCPeerConnection === 'undefined') return;
  let link = peers.get(id);
  const version = data.generation ?? 0;
  try {
    if (data.restart && offerer) {
      if (!link || performance.now() - link.startedAt > 1000) void offer(id);
      return;
    }
    if (data.sdp?.type === 'offer' && !offerer) {
      if (link && link.generation !== version) {
        closeRtcPeer(id);
        link = undefined;
      }
      link ??= createPeer(id, version);
    }
    if (!link && !offerer && data.candidate) link = createPeer(id, version);
    if (!link || (data.generation !== undefined && link.generation !== version)) return;
    const pc = link.pc;
    if (data.sdp?.type === (offerer ? 'answer' : 'offer')) {
      await pc.setRemoteDescription(data.sdp);
      if (peers.get(id) !== link) return;
      for (const c of link.candidates.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      if (!offerer) {
        await pc.setLocalDescription(await pc.createAnswer());
        if (peers.get(id) === link) signal(id, { sdp: pc.localDescription!, generation: version });
      }
    } else if (data.candidate) {
      if (pc.remoteDescription) await pc.addIceCandidate(data.candidate);
      else if (link.candidates.length < 64) link.candidates.push(data.candidate);
    }
  } catch {
    refreshUi();
  }
}

/** Reconcile only changed seats, including after a new Socket.IO connection. */
export function initRtc(
  socket: Socket,
  code: string,
  ids: string[],
  isHost: boolean,
  onMessage: Handler,
) {
  if (socket !== signalSocket || roomCode !== code || isHost !== offerer) {
    closeRtc();
    signalSocket = socket;
    signalSocket.on('rtc-signal', handleSignal);
    roomCode = code;
    offerer = isHost;
  }
  messageHandler = onMessage;
  allowed = new Set(ids);
  for (const id of peers.keys()) if (!allowed.has(id)) closeRtcPeer(id);
  if (isHost) for (const id of ids) if (!peers.has(id)) void offer(id);
  refreshUi();
}

export function isRtcOpen(peerId: string) {
  const link = peers.get(peerId);
  return !!link && usable(link);
}

/** Keep one state in a single SCTP message when both sides support it.
 * Conservative peers and unusually large waves use the fragmenter. */
export function needsFragments(peerId: string, bytes: number) {
  if (bytes <= 14 * 1024) return false;
  const link = peers.get(peerId);
  if (!link || !connected(link)) return false;
  const budget = link.pc.sctp?.maxMessageSize ?? 0;
  return bytes > Math.min(budget, 48 * 1024);
}

/** A brief gap gets a few redundant updates before the slower route detector
 * changes the HUD. Keep the direct send running. The receiver accepts only
 * the first copy of each sequence number. Legacy rooms lack that guarantee. */
function coverGap(link: Link, now: number) {
  // Inputs run at 30 Hz. A large horde can slow snapshots to 20 Hz.
  // Leave room for a lost packet and jitter before covering either lane.
  const grace = Math.min(360, (offerer ? 95 : 120) + Math.max(0, link.rtt) * 0.5);
  if (now - link.gameAt < grace) return now < link.coverUntil;
  if (now - link.requestedAt >= 90 && link.state.bufferedAmount <= DIRECT_BUFFER_LIMIT) {
    link.requestedAt = now;
    sendString(link, JSON.stringify({ t: '__ping', d: now, stalled: true }));
  }
  return true;
}

/** 'both' includes recovery probes. 'skip' drops an obsolete frame on a
 * briefly saturated peer without building up a second queue on the relay. */
export function sendRtc(
  peerId: string,
  packets: readonly ArrayBuffer[] | ArrayBuffer | string,
  sequenced: boolean,
): 'peer' | 'relay' | 'both' | 'skip' {
  const link = peers.get(peerId);
  if (!link || !connected(link)) return 'relay';
  const now = performance.now();
  if (!link.sentAt || now - link.sentAt > 2000) {
    link.gameAt = link.confirmedAt = now;
  }
  link.sentAt = now;
  if (link.state.bufferedAmount > DIRECT_BUFFER_LIMIT) link.saturatedAt ||= now;
  else link.saturatedAt = 0;
  const direct = usable(link, now);
  if (!direct) {
    // Keep sending an occasional real game packet while the socket carries
    // the live feed. This recovers automatically even after asymmetric loss.
    if (now - link.probeAt < 105) return 'relay';
    link.probeAt = now;
  }
  const backup = !direct || (sequenced && coverGap(link, now));
  if (link.state.bufferedAmount > DIRECT_BUFFER_LIMIT) return backup ? 'relay' : 'skip';
  try {
    if (typeof packets === 'string') link.state.send(packets);
    else if (packets instanceof ArrayBuffer) link.state.send(packets);
    else for (const part of packets) link.state.send(part);
    return backup ? 'both' : 'peer';
  } catch {
    return 'relay';
  }
}

export function closeRtcPeer(id: string) {
  const link = peers.get(id);
  if (!link) return;
  peers.delete(id);
  clearInterval(link.timer);
  link.state.onclose = link.pc.onconnectionstatechange = null;
  link.state.close();
  link.pc.close();
  refreshUi();
}
export function closeRtc() {
  signalSocket?.off('rtc-signal', handleSignal);
  signalSocket = null;
  allowed.clear();
  messageHandler = null;
  for (const id of peers.keys()) closeRtcPeer(id);
  refreshUi();
}
