import { randomBytes, randomInt } from 'node:crypto';
import {
  CHARACTER_IDS,
  CLIENT_REQUESTS,
  DIRECT_EVENTS,
  GAME_EVENTS,
  MAX_EVENT_BYTES,
  MAX_INPUT_BYTES,
  MAX_PLAYERS,
  MAX_POLL_FRAME_CHARS,
  MAX_SIGNAL_BYTES,
  MAX_SNAPSHOT_BYTES,
  PROTOCOL_VERSION,
  RATE_LIMITS,
  REJOIN_MS,
  ROOM_ALPHABET,
  ROOM_PATTERN,
} from '../shared/protocol.js';

const character = (id) => (CHARACTER_IDS.includes(id) ? id : 'cypher');
const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
// JSON.stringify accepts nesting that overflows Socket.IO's recursive binary
// scan during emit. That throw would end the process and every live room.
const shallow = (value, left = 24) =>
  !value ||
  typeof value !== 'object' ||
  (left > 0 && Object.values(value).every((child) => shallow(child, left - 1)));
const validFrame = (frame, limit) => {
  if (Buffer.isBuffer(frame)) return frame.length > 0 && frame.length <= limit;
  if (!isObject(frame) || !shallow(frame)) return false;
  try {
    return Buffer.byteLength(JSON.stringify(frame)) <= limit;
  } catch {
    return false;
  }
};
const codeFor = (payload) =>
  typeof payload.roomCode === 'string' ? payload.roomCode.trim().toUpperCase() : '';

// Socket.IO sends a binary event header and its attachment separately. Each
// can cost another full HTTP round trip. A negotiated polling hop can carry
// both in one text packet. Keep checkpoints and WebSocket messages binary.
const pollFrames = new WeakMap();
function readFrame(socket, state) {
  if (typeof state !== 'string') return state;
  if (
    !socket.data.pollFrame ||
    !state.length ||
    state.length % 4 ||
    state.length > MAX_POLL_FRAME_CHARS
  )
    return null;
  const bytes = Buffer.from(state, 'base64');
  // Buffer.from tolerates junk, alternate alphabets and missing padding.
  if (!bytes.length || bytes.length > MAX_SNAPSHOT_BYTES || bytes.toString('base64') !== state)
    return null;
  pollFrames.set(bytes, state);
  return bytes;
}
function frameFor(socket, state) {
  if (!socket.data.pollFrame || socket.conn.transport.name !== 'polling' || !Buffer.isBuffer(state))
    return state;
  let text = pollFrames.get(state);
  if (!text) {
    text = state.toString('base64');
    pollFrames.set(state, text);
  }
  return text;
}
function packetFor(socket, name, data) {
  if (name !== 'host-state-update') return data;
  const state = frameFor(socket, data.state);
  return state === data.state ? data : { ...data, state };
}
const protocolFor = (payload) => payload.protocol ?? 1;
const newCode = () =>
  Array.from({ length: 4 }, () => ROOM_ALPHABET[randomInt(ROOM_ALPHABET.length)]).join('');

/**
 * A seat id is stable for the lifetime of a party. A transport id is not.
 * Only the seat owner receives its resume token. The public roster contains
 * neither tokens nor live socket references.
 */
function roster(room) {
  return {
    roomCode: room.code,
    started: room.started,
    ended: room.ended,
    epoch: room.epoch,
    protocol: room.protocol,
    corruption: room.corruption,
    arena: room.arena,
    players: [...room.players].map(([connectionId, p]) => ({
      connectionId,
      slot: p.slot,
      name: p.name,
      character: p.character,
      ready: p.ready,
      isHost: connectionId === room.hostId,
      online: !!p.socket && !p.suspended,
      // This is a public counter for this absence, never a resume credential.
      reservation: !room.started && !p.socket ? p.reservation : undefined,
    })),
  };
}

function addSeat(room, socket, data, sanitizeName) {
  const host = socket.id === room.hostId;
  // The badge stays with the pilot, even across a host change or rematch.
  // Disconnected seats retain their slot until they actually leave the map.
  const taken = new Set([...room.players.values()].map((p) => p.slot));
  let slot = 0;
  while (taken.has(slot)) slot++;
  const seat = {
    slot,
    name: sanitizeName(data.name, host ? 'HOST' : 'PLAYER'),
    character: character(data.character),
    ready: host,
    token: randomBytes(24).toString('base64url'),
    onlineAt: Date.now(),
    lastLive: Date.now(),
    visible: true,
    alive: true,
    socket,
    reservation: 0,
  };
  room.players.set(socket.id, seat);
  attach(room, socket.id, seat, socket);
  return seat;
}

function attach(room, id, seat, socket) {
  socket.data.room = room;
  socket.data.seatId = id;
  socket.data.pollFrame =
    room.protocol === PROTOCOL_VERSION && socket.handshake.auth?.pollFrame === 1 ? 1 : undefined;
  seat.socket = socket;
  // An abandoned HTTP poll can remain connected until the next ping timeout.
  // Only the departing page can pass this one-use key to its replacement.
  seat.reloadKey =
    room.protocol === PROTOCOL_VERSION && socket.conn.transport.name === 'polling'
      ? randomBytes(18).toString('base64url')
      : undefined;
  seat.lastLive = seat.onlineAt = Date.now();
  seat.visible = true;
  seat.synced = false;
  seat.hiddenAt = 0;
  seat.suspended = false;
  seat.expires = 0;
  socket.join(room.code);
}

// TCP can deliver several seconds of these replaceable updates at once.
// Keep the forwarding budget at two seconds. A separate arrival budget
// distinguishes one delayed burst from sustained excess or a flood.
const replaceable = new Set([
  'client-update',
  'host-update',
  'host-checkpoint',
  'seat-live',
  'net-ping',
]);
function admit(buckets, name) {
  const rate = RATE_LIMITS[name];
  const now = performance.now();
  let bucket = buckets.get(name);
  if (!bucket) {
    bucket = { at: now, left: rate * 2, arrivals: replaceable.has(name) ? rate * 8 : undefined };
    buckets.set(name, bucket);
  }
  const earned = ((now - bucket.at) * rate) / 1000;
  bucket.at = now;
  bucket.left = Math.min(rate * 2, bucket.left + earned);
  if (bucket.arrivals !== undefined) {
    bucket.arrivals = Math.min(rate * 8, bucket.arrivals + earned);
    if (bucket.arrivals < 1) return 'reject';
    bucket.arrivals--;
  }
  if (bucket.left < 1) return bucket.arrivals === undefined ? 'reject' : 'throttle';
  bucket.left--;
  return 'accept';
}

// A web socket can also be busy sending the previous binary packet. Retain
// just the most recent state per sender until the transport can accept it.
function sendFresh(socket, name, payload) {
  if (!socket?.connected) return;
  const transport = socket.conn.transport;
  const room = socket.data.room;
  if (transport.writable) {
    socket.volatile.emit(name, packetFor(socket, name, payload));
    return;
  }
  const pending = (socket.data.pending ??= new Map());
  if (!pending.size) {
    const flush = () => {
      transport.off('ready', flush);
      socket.conn.off('upgrade', flush);
      for (const { event, data, source } of pending.values()) {
        if (
          socket.connected &&
          socket.data.room === source &&
          !source.ended &&
          data.epoch === source.epoch
        )
          socket.emit(event, packetFor(socket, event, data));
      }
      pending.clear();
    };
    transport.once('ready', flush);
    socket.conn.once('upgrade', flush);
  }
  pending.set(payload.playerId ?? name, { event: name, data: payload, source: room });
}

export function registerRooms(
  io,
  { sanitizeName, rejoinMs = REJOIN_MS, failoverMs = 2800, maxRooms = 2000 },
) {
  const rooms = new Map();
  const drops = new Map();
  const throttled = new Map();
  const publish = (room) => io.to(room.code).emit('lobby-state', roster(room));

  // Reserved rooms cost their creator no connection. When the service is full,
  // give up the oldest one with nobody online, lobbies before live matches.
  function reclaim() {
    let oldest;
    for (const room of rooms.values()) {
      if ([...room.players.values()].some((p) => p.socket)) continue;
      if (!room.started || room.ended) {
        oldest = room;
        break;
      }
      oldest ??= room;
    }
    return !!oldest && rooms.delete(oldest.code);
  }

  function changeHost(room, now, force = false, syncedOnly = false) {
    const current = room.players.get(room.hostId);
    if (
      !force &&
      current?.socket &&
      current.visible &&
      (!room.started || now - current.lastLive < failoverMs * 2)
    )
      return false;
    const candidates = [...room.players].filter(
      ([id, p]) =>
        id !== room.hostId &&
        (!syncedOnly || p.synced) &&
        p.socket &&
        (force ||
          (p.visible && (!room.started || now - p.lastLive < Math.max(2500, failoverMs * 2)))),
    );
    const next =
      candidates.find(([, p]) => p.alive && p.visible) ??
      candidates.find(([, p]) => p.visible) ??
      candidates[0];
    if (!next) return false;
    room.hostId = next[0];
    next[1].ready = true;
    room.epoch++;
    room.hostAwayAt = 0;
    io.to(room.code).emit('host-changed', roster(room));
    return true;
  }

  function removeSeat(room, id) {
    const seat = room.players.get(id);
    if (!seat) return;
    seat.socket?.leave(room.code);
    if (seat.socket) seat.socket.data.room = null;
    room.players.delete(id);
    io.to(room.code).emit('player-left', { playerId: id });
    if (!room.players.size || (room.protocol === 1 && room.hostId === id)) {
      io.to(room.code).emit('host-disconnected');
      for (const p of room.players.values()) {
        if (p.socket) {
          p.socket.leave(room.code);
          p.socket.data.room = null;
        }
      }
      rooms.delete(room.code);
      return;
    }
    if (room.hostId === id) changeHost(room, Date.now(), true);
    publish(room);
  }

  // One bounded sweep for all rooms, no orphan timeout closures on reconnect.
  const sweep = setInterval(
    () => {
      const now = Date.now();
      for (const room of rooms.values()) {
        if (room.protocol === 1) continue;
        let rosterChanged = false;
        for (const [id, seat] of room.players) {
          if (!seat.socket && seat.expires <= now) removeSeat(room, id);
          // A suspended browser can keep its socket alive for minutes without
          // advancing the simulation. Reserve the seat, but don't leave an
          // immortal ghost blocking a wipe or count it towards wave strength.
          else if (
            room.started &&
            !room.ended &&
            seat.socket &&
            !seat.suspended &&
            ((seat.hiddenAt && now - seat.hiddenAt >= failoverMs) ||
              now - seat.lastLive > Math.max(5000, failoverMs * 2))
          ) {
            seat.suspended = true;
            rosterChanged = true;
          }
        }
        if (!room.players.size) continue;
        const host = room.players.get(room.hostId);
        // Opening a share sheet or checking messages at the scoreboard is
        // safe. Only a running simulation needs a visible, ticking host.
        // A disconnected host can still be replaced in every phase.
        if (host?.socket && (!room.started || room.ended)) continue;
        // Most short Socket.IO reconnects finish inside 800ms. Let an
        // already synchronized peer continue after that instead of waiting
        // for the longer suspended-tab grace period.
        if (
          !host?.socket &&
          room.started &&
          !room.ended &&
          room.hostAwayAt &&
          now - room.hostAwayAt >= Math.min(900, failoverMs) &&
          changeHost(room, now, false, true)
        )
          continue;
        if (
          !host ||
          (room.hostAwayAt && now - room.hostAwayAt >= failoverMs) ||
          (room.started && !room.ended && host.socket && now - host.lastLive > failoverMs * 2)
        ) {
          if (changeHost(room, now)) rosterChanged = false;
        }
        if (rosterChanged) publish(room);
      }
    },
    Math.min(500, failoverMs / 2),
  ).unref();

  io.on('connection', (socket) => {
    const buckets = new Map();
    let strikes = 0;

    const deny = (message) => socket.emit('join-error', { message });
    function reject(name, reason) {
      const key = name + '/' + reason;
      drops.set(key, (drops.get(key) ?? 0) + 1);
      if (!strikes || strikes === 7) console.warn('[rooms] Dropped', key);
      if (++strikes >= 8) socket.disconnect(true);
    }
    function receive(name, fn) {
      socket.on(name, (data = {}) => {
        const decision = admit(buckets, name);
        if (decision === 'reject') return reject(name, 'rate');
        if (decision === 'throttle') {
          throttled.set(name, (throttled.get(name) ?? 0) + 1);
          return;
        }
        if (!isObject(data)) return reject(name, 'payload');
        fn(data);
      });
    }
    function member(name, fn, role = 'any', inRun = false) {
      receive(name, (data) => {
        const { room, seatId } = socket.data;
        if (!room || room.code !== data.roomCode || room.players.get(seatId)?.socket !== socket)
          return reject(name, 'membership');
        // Ignore delayed input from the old authority after a migration.
        if (data.epoch !== undefined && data.epoch !== room.epoch) return;
        if (
          (role === 'host' && room.hostId !== seatId) ||
          (role === 'guest' && room.hostId === seatId)
        )
          return reject(name, 'role');
        if (inRun && (!room.started || room.ended)) return;
        fn(data, room, seatId, room.players.get(seatId));
      });
    }
    function welcome(name, room, seat) {
      socket.emit(name, {
        roomCode: room.code,
        hostId: room.hostId,
        seatId: socket.data.seatId,
        protocol: room.protocol,
        ...(room.protocol >= 2 ? { token: seat.token } : {}),
        reloadKey: seat.reloadKey,
        pollFrame: socket.data.pollFrame,
      });
      publish(room);
    }
    receive('host-create-room', (data) => {
      if (socket.data.room) return deny('Leave your current party first.');
      if (rooms.size >= maxRooms && !reclaim()) return deny('Lobbies are busy. Try again shortly.');
      if (![1, PROTOCOL_VERSION].includes(protocolFor(data)))
        return deny('Update the game to host a party.');
      let code;
      do code = newCode();
      while (rooms.has(code));
      const room = {
        code,
        hostId: socket.id,
        started: false,
        ended: false,
        epoch: 0,
        protocol: protocolFor(data),
        players: new Map(),
        checkpoint: null,
        arena:
          protocolFor(data) === PROTOCOL_VERSION && data.arena === 'data_core'
            ? 'data_core'
            : 'pit',
        corruption: Number.isInteger(data.corruption)
          ? Math.min(10, Math.max(0, data.corruption))
          : 0,
      };
      rooms.set(code, room);
      welcome('room-created', room, addSeat(room, socket, data, sanitizeName));
    });
    receive('client-join-room', (data) => {
      if (socket.data.room) return deny('Leave your current party first.');
      const code = codeFor(data);
      const room = ROOM_PATTERN.test(code) && rooms.get(code);
      if (!room) return deny('Room not found. Check the code or host a new lobby.');
      if (protocolFor(data) !== room.protocol)
        return deny('Different game versions. Refresh both games first.');
      if (room.started) return deny('Run already in progress.');
      if (room.players.size >= MAX_PLAYERS) return deny('Room is full.');
      welcome('joined-room', room, addSeat(room, socket, data, sanitizeName));
    });
    receive('resume-room', (data) => {
      const room = rooms.get(codeFor(data));
      const seat = room?.players.get(data.seatId);
      if (
        socket.data.room ||
        !seat ||
        room.protocol !== PROTOCOL_VERSION ||
        seat.token !== data.token ||
        (!seat.socket && seat.expires <= Date.now())
      )
        return deny('This seat has expired. Join a new party.');
      if (seat.socket) {
        // A duplicated tab has a resume ticket but no pagehide key. Leave
        // that seat alone, including when the original tab is only hidden.
        if (data.cold !== true || !seat.reloadKey || data.reloadKey !== seat.reloadKey)
          return socket.emit('resume-pending');
        const abandoned = seat.socket;
        seat.socket = null;
        abandoned.data.room = null;
        abandoned.leave(room.code);
        abandoned.conn.close(true);
      }
      // The newly loaded page has no live world. Prefer an up-to-date peer
      // to rewinding the party to the last server checkpoint. A warm socket
      // reconnect still owns its live simulation and keeps the host seat.
      if (room.hostId === data.seatId && data.cold === true && room.started && !room.ended)
        changeHost(room, Date.now(), false, true);
      attach(room, data.seatId, seat, socket);
      if (room.hostId === data.seatId) room.hostAwayAt = 0;
      if (!room.players.get(room.hostId)?.socket) changeHost(room, Date.now(), true);
      socket.emit('seat-resumed', {
        seatId: data.seatId,
        token: seat.token,
        reloadKey: seat.reloadKey,
        pollFrame: socket.data.pollFrame,
        lobby: roster(room),
        checkpoint: frameFor(socket, room.checkpoint),
        result: room.result,
      });
      socket.to(room.code).emit('player-returned', { playerId: data.seatId });
      publish(room);
    });
    member('leave-room', (_, room, id) => removeSeat(room, id));
    member(
      'release-reservation',
      ({ targetId, reservation }, room, id) => {
        if (room.protocol !== PROTOCOL_VERSION || room.started || targetId === id) return;
        const seat = room.players.get(targetId);
        // They may have returned or dropped again since the host opened the
        // confirmation. A stale click must leave the new reservation intact.
        if (!seat || seat.socket || seat.reservation !== reservation) return;
        removeSeat(room, targetId);
      },
      'host',
    );
    member('lobby-set', (data, room, id, p) => {
      if (room.started) return;
      if (typeof data.ready === 'boolean' && id !== room.hostId) p.ready = data.ready;
      if (CHARACTER_IDS.includes(data.character)) p.character = data.character;
      if (typeof data.name === 'string' && data.name.trim())
        p.name = sanitizeName(data.name, p.name);
      publish(room);
    });
    member(
      'start-game',
      (_, room) => {
        if (room.started) return;
        if (room.protocol >= 2 && room.players.size < 2)
          return socket.emit('start-rejected', { message: 'Invite another fighter to start.' });
        if ([...room.players.values()].some((p) => !p.ready || !p.socket)) {
          return socket.emit('start-rejected', { message: 'Wait for everyone to ready up.' });
        }
        room.started = true;
        room.epoch++;
        for (const p of room.players.values()) {
          p.lastLive = Date.now();
          p.synced = false;
        }
        io.to(room.code).emit('game-started', roster(room));
      },
      'host',
    );
    member(
      'return-lobby',
      (_, room) => {
        if (!room.ended) return;
        room.started = room.ended = false;
        room.checkpoint = room.result = null;
        room.epoch++;
        // End the reservation with its run. Disconnected seats otherwise
        // block everyone else from playing again for the full recovery window.
        for (const [id, p] of room.players) {
          if (!p.socket) {
            room.players.delete(id);
            continue;
          }
          p.suspended = false;
          p.ready = id === room.hostId;
          p.alive = true;
        }
        io.to(room.code).emit('party-returned', roster(room));
      },
      'host',
    );
    member('seat-live', (data, room, id, p) => {
      p.lastLive = Date.now();
      p.alive = data.alive !== false;
      p.synced = room.started && data.synced === true;
      p.visible = data.visible !== false;
      p.hiddenAt = p.visible ? 0 : p.hiddenAt || Date.now();
      if (p.visible && p.suspended) {
        p.suspended = false;
        publish(room);
      }
      if (room.hostId === id) room.hostAwayAt = p.visible ? 0 : room.hostAwayAt || Date.now();
    });
    receive('net-ping', (data) => {
      if (Number.isFinite(data.at)) socket.volatile.emit('net-pong', { at: data.at });
    });
    member(
      'client-update',
      ({ state }, room, id) => {
        if (!validFrame(state, MAX_INPUT_BYTES)) return reject('client-update', 'payload');
        sendFresh(room.players.get(room.hostId)?.socket, 'client-state-update', {
          playerId: id,
          state,
          epoch: room.epoch,
        });
      },
      'guest',
      true,
    );
    member(
      'host-update',
      ({ state: packet, targets, checkpoint }, room, _, host) => {
        const state = readFrame(socket, packet);
        if (!validFrame(state, MAX_SNAPSHOT_BYTES)) return reject('host-update', 'payload');
        // A complete relay frame also serves as the room recovery point.
        if (checkpoint === true && Buffer.isBuffer(state)) room.checkpoint = state;
        host.lastLive = Date.now();
        for (const [id, p] of room.players) {
          if (!p.socket || id === room.hostId || (Array.isArray(targets) && !targets.includes(id)))
            continue;
          sendFresh(p.socket, 'host-state-update', { state, epoch: room.epoch });
        }
      },
      'host',
      true,
    );
    member(
      'host-checkpoint',
      ({ state: packet }, room, _, host) => {
        const state = readFrame(socket, packet);
        if (!Buffer.isBuffer(state) || !validFrame(state, MAX_SNAPSHOT_BYTES))
          return reject('host-checkpoint', 'payload');
        room.checkpoint = state;
        host.lastLive = Date.now();
      },
      'host',
      true,
    );
    member(
      'shoot-event',
      ({ projectileData: p }, room, id) => {
        if (
          typeof p?.weaponId !== 'string' ||
          p.weaponId.length > 48 ||
          !Number.isFinite(p.dir?.x) ||
          !Number.isFinite(p.dir?.z)
        )
          return reject('shoot-event', 'payload');
        socket.to(room.code).volatile.emit('remote-shoot', {
          weaponId: p.weaponId,
          dir: { x: p.dir.x, z: p.dir.z },
          connectionId: id,
          epoch: room.epoch,
        });
      },
      'any',
      true,
    );
    member(
      'sync-game-event',
      ({ eventType, data = {} }, room) => {
        if (!GAME_EVENTS.includes(eventType) || !validFrame(data, MAX_EVENT_BYTES))
          return reject('sync-game-event', 'payload');
        const event = { eventType, data, epoch: room.epoch };
        if (eventType === 'game-over' || eventType === 'victory') {
          room.ended = true;
          room.result = event;
        }
        socket.to(room.code).emit('game-event', event);
      },
      'host',
      true,
    );
    member(
      'direct-event',
      ({ targetId, eventType, data = {} }, room) => {
        if (!DIRECT_EVENTS.includes(eventType) || !validFrame(data, MAX_EVENT_BYTES))
          return reject('direct-event', 'payload');
        room.players
          .get(targetId)
          ?.socket?.emit('game-event', { eventType, data, epoch: room.epoch });
      },
      'host',
      true,
    );
    member(
      'client-request',
      ({ reqType, data = {} }, room, id) => {
        if (!CLIENT_REQUESTS.includes(reqType) || !validFrame(data, MAX_EVENT_BYTES))
          return reject('client-request', 'payload');
        room.players
          .get(room.hostId)
          ?.socket?.emit('client-request', { fromId: id, reqType, data, epoch: room.epoch });
      },
      'guest',
      true,
    );
    member('rtc-signal', ({ targetId, data }, room, id) => {
      if (
        targetId === id ||
        (targetId !== room.hostId && id !== room.hostId) ||
        !validFrame(data, MAX_SIGNAL_BYTES)
      )
        return reject('rtc-signal', 'payload');
      room.players
        .get(targetId)
        ?.socket?.emit('rtc-signal', { fromId: id, data, epoch: room.epoch });
    });
    socket.on('disconnect', (reason) => {
      const { room, seatId: id } = socket.data;
      const p = room?.players.get(id);
      if (p?.socket !== socket) return;
      if (
        room.protocol === 1 ||
        reason === 'client namespace disconnect' ||
        reason === 'server namespace disconnect'
      ) {
        removeSeat(room, id);
        return;
      }
      p.socket = null;
      p.reservation++;
      p.expires = Date.now() + rejoinMs;
      if (id === room.hostId) room.hostAwayAt = Date.now();
      publish(room);
    });
  });
  return { rooms, drops, throttled, close: () => clearInterval(sweep) };
}
