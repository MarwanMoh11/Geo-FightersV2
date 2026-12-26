/** Installed in each local test page before the game constructs a connection.
 * A real unordered RTC channel carries every packet that leaves this shim.
 * Restrict ICE to host candidates so the test never contacts STUN or TURN.
 */
export function conditionRtc() {
  const state = (window.__link = {
    mode: 'clean',
    sent: 0,
    dropped: 0,
    delayed: 0,
    blocked: 0,
    control: 0,
    fragmented: 0,
    whole: 0,
    smallChannel: false,
  });
  const Peer = window.RTCPeerConnection;
  if (!Peer) return;
  window.RTCPeerConnection = class extends Peer {
    get sctp() {
      return state.smallChannel ? { maxMessageSize: 16384 } : super.sctp;
    }
    constructor(config) {
      super({ ...config, iceServers: [] });
    }
    createDataChannel(name, options) {
      const channel = super.createDataChannel(name, options);
      if (name !== 'state') return channel;
      const send = channel.send.bind(channel);
      let probes = 0;
      channel.send = (packet) => {
        if (packet instanceof ArrayBuffer) {
          if (new DataView(packet).getUint32(0) === 0x47464601) state.fragmented++;
          else if (packet.byteLength > 14 * 1024) state.whole++;
        }
        const probe = typeof packet === 'string' && packet.startsWith('{"t":"__');
        const interrupted = () =>
          state.mode === 'blackout' || (state.mode === 'data-only' && !probe);
        if (interrupted()) {
          state.blocked++;
          return;
        }
        if (state.mode === 'data-only' && probe) state.control++;
        if (state.mode !== 'direct') return send(packet);
        const i = probe ? ++probes : ++state.sent;
        if (!probe && i % 10 === 0) {
          state.dropped++;
          return;
        }
        const late = !probe && i % 7 === 0;
        if (late) state.delayed++;
        const delay = 45 + [-15, 0, 15, -8, 8][i % 5] + (late ? 210 : 0);
        setTimeout(() => {
          if (interrupted()) {
            state.blocked++;
            return;
          }
          if (channel.readyState === 'open') send(packet);
        }, delay);
      };
      return channel;
    }
  };
}

/** Inject impairment after Socket.IO has assembled each binary event. Delaying
 * individual WebSocket writes would separate an event from its attachment.
 * Keep the delivered order of this reliable transport and omit only frames
 * the game already declares volatile. Signaling and decisions stay untouched.
 */
export function conditionRelay(io) {
  const counters = {};
  io.on('connection', (socket) => {
    let due = 0;
    socket.use(([event], next) => {
      if (event !== 'host-update' && event !== 'client-update') return next();
      const row = (counters[event] ??= { sent: 0, dropped: 0 });
      const i = ++row.sent;
      if (i % 10 === 0) {
        row.dropped++;
        return;
      }
      const now = performance.now();
      due = Math.max(due + 1, now + 65 + [-20, 0, 20, -10, 10][i % 5]);
      setTimeout(
        () => {
          if (socket.connected) next();
        },
        Math.ceil(due - now),
      );
    });
  });
  return counters;
}

/** Delay both sides of every long poll, including POST acknowledgements.
 * Delaying only the gameplay handler would hide the cost of sending a header
 * and a binary attachment across two consecutive HTTP requests. */
export function conditionPolling(io) {
  const counts = { requests: 0, inline: 0, attachments: 0 };
  io.engine.use((req, res, next) => {
    if (req._query?.transport !== 'polling') return next();
    counts.requests++;
    const end = res.end.bind(res);
    res.end = (...args) => {
      setTimeout(() => {
        if (!res.destroyed) end(...args);
      }, 35);
      return res;
    };
    setTimeout(next, 35);
  });
  io.on('connection', (socket) => {
    socket.on('host-update', ({ state }) => {
      if (typeof state === 'string') counts.inline++;
      else counts.attachments++;
    });
  });
  return counts;
}

/** Observe the actual game loop, with a time base shared by the two pages.
 * Sent and applied counters are updated after capture and after validation.
 * Host HUD sync runs at the end of the same tick, before the microtask.
 */
export function attachProbe() {
  const net = window.__coop.net;
  const own = world.with('isLocalPlayer').first;
  const other = net.remotePlayers.values().next().value;
  const host = uiState.isHost;
  const debug = net.netDebug;
  const clock = () => performance.timeOrigin + performance.now();
  const trace = (window.__trace = { poses: [], updates: [], inputs: [], keys: [] });
  if (host) {
    let seq = other.netSeq;
    Object.defineProperty(other, 'netSeq', {
      configurable: true,
      enumerable: true,
      get: () => seq,
      set(n) {
        seq = n;
        trace.inputs.push({ at: clock(), seq: n });
      },
    });
  }
  const count = host ? 'sent' : 'applied';
  let value = debug[count];
  Object.defineProperty(debug, count, {
    configurable: true,
    enumerable: true,
    get: () => value,
    set(n) {
      value = n;
      const at = clock();
      const record = () => trace.updates.push({ at, time: uiState.gameTime });
      if (host) queueMicrotask(record);
      else record();
    },
  });
  function key(e) {
    if (e.repeat || !['ArrowLeft', 'ArrowRight'].includes(e.code)) return;
    trace.keys.push({
      at: clock(),
      down: e.type === 'keydown',
      sign: e.code === 'ArrowRight' ? 1 : -1,
      x: own.position.x,
    });
  }
  window.addEventListener('keydown', key, true);
  window.addEventListener('keyup', key, true);
  function sample() {
    trace.poses.push({
      at: clock(),
      self: own.position.x,
      other: other.position.x,
      seq: other.netSeq ?? 0,
    });
    requestAnimationFrame(sample);
  }
  sample();
}

export function readTrace() {
  const { applied, sent, invalid, stale, peerFrames, relayFrames, dualFrames } =
    __coop.net.netDebug;
  return {
    ...__trace,
    link: { ...__link },
    applied,
    sent,
    invalid,
    stale,
    peerFrames,
    relayFrames,
    dualFrames,
    transport: uiState.netTransport,
    peer: uiState.peerId,
    room: uiState.roomCode,
  };
}

function quantile(values, q) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  return +sorted[Math.ceil(q * sorted.length) - 1].toFixed(2);
}

/** Compare the remote mirror with its owner at the same wall-clock time.
 * Interpolate only the reference samples for alignment across render ticks.
 */
function motion(owner, mirror) {
  const local = [],
    remote = [],
    movingError = [],
    settle = [],
    finalError = [];
  const a = owner.poses,
    b = mirror.poses;
  for (let j = 0; j < owner.keys.length; j += 2) {
    const down = owner.keys[j],
      up = owner.keys[j + 1];
    if (!down.down || !up || up.down) throw new Error('Incomplete keyboard movement');
    const end = owner.keys[j + 2]?.at ?? Math.min(a.at(-1).at, b.at(-1).at);
    const firstLocal = a.find(
      (p) => p.at >= down.at && p.at < end && (p.self - down.x) * down.sign > 0.025,
    );
    const firstRemote = b.find(
      (p) => p.at >= down.at && p.at < end && (p.other - down.x) * down.sign > 0.025,
    );
    if (!firstLocal || !firstRemote)
      throw new Error('A real keyboard edge failed to move both copies');
    local.push(firstLocal.at - down.at);
    remote.push(firstRemote.at - down.at);
    let ref = 1;
    for (const p of b) {
      if (p.at < down.at || p.at > up.at || p.at < a[0].at) continue;
      while (ref < a.length && a[ref].at < p.at) ref++;
      if (ref >= a.length) continue;
      const prev = a[ref - 1],
        next = a[ref];
      const t = (p.at - prev.at) / (next.at - prev.at || 1);
      movingError.push(Math.abs(p.other - (prev.self + t * (next.self - prev.self))));
    }
    const after = b.filter((p) => p.at >= up.at && p.at < end);
    if (!after.length) throw new Error('Missing post-move samples');
    const lastOutside = after.findLastIndex((p) => Math.abs(p.other - up.x) > 0.1);
    const stable = after[lastOutside + 1];
    if (!stable) throw new Error('Peer never converged after key release');
    settle.push(stable.at - up.at);
    finalError.push(Math.abs(after.at(-1).other - up.x));
  }
  if (!movingError.length) throw new Error('Missing simultaneous movement samples');
  return {
    entries: local.length,
    ownMs: quantile(local, 0.5),
    ownP95Ms: quantile(local, 0.95),
    mirrorMs: quantile(remote, 0.5),
    mirrorP95Ms: quantile(remote, 0.95),
    maxOwnMs: quantile(local, 1),
    maxMirrorMs: quantile(remote, 1),
    movingErrorP95: quantile(movingError, 0.95),
    settledMs: quantile(settle, 1),
    finalError: quantile(finalError, 1),
  };
}

export function metrics(host, guest) {
  const sentAt = new Map(host.updates.map((r) => [r.time, r.at]));
  const ages = [],
    gaps = [],
    jitter = [];
  let regressed = 0;
  let previous;
  for (const row of guest.updates) {
    const start = sentAt.get(row.time);
    if (start === undefined) continue;
    const age = row.at - start;
    ages.push(age);
    if (previous) {
      if (row.time <= previous.time) regressed++;
      gaps.push(row.at - previous.at);
      jitter.push(Math.abs(age - previous.age));
    }
    previous = { ...row, age };
  }
  let inputRegressions = 0;
  for (let i = 1; i < host.poses.length; i++)
    if (host.poses[i].seq < host.poses[i - 1].seq) inputRegressions++;
  return {
    samples: ages.length,
    ageMs: quantile(ages, 0.5),
    ageP95Ms: quantile(ages, 0.95),
    gapP95Ms: quantile(gaps, 0.95),
    jitterP95Ms: quantile(jitter, 0.95),
    regressed,
    inputRegressions,
    input: motion(guest, host),
    snapshots: motion(host, guest),
  };
}
