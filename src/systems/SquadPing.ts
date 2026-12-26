import { world, type Entity } from '../core/world';
import { uiState } from '../core/UIState.svelte';
import { emitParty, getEpoch, getLocalConnectionId, inCurrentRun } from '../core/net/party';
import { playSquadPing } from '../core/audio';

type Ping = (typeof uiState.squadPings)[number];
// Pings have a local lifetime even before the shared battle clock starts.
// Only positions and pilot IDs cross the wire. Ignore a sender's timestamp.
const LIFE = 5;
const COOLDOWN = 2.5;
const sentAt = new WeakMap<Entity, { at: number; seat: string; epoch: number; down: boolean }>();

export function receivePing(data: Partial<Ping> | null) {
  if (
    !data ||
    typeof data.id !== 'string' ||
    !uiState.lobby.players.some((p) => p.connectionId === data.id) ||
    typeof data.x !== 'number' ||
    typeof data.z !== 'number' ||
    !Number.isFinite(data.x) ||
    !Number.isFinite(data.z) ||
    Math.abs(data.x) > 71 ||
    Math.abs(data.z) > 71
  )
    return;
  const now = performance.now() / 1000;
  const ping: Ping = {
    id: data.id,
    x: data.x,
    z: data.z,
    down: data.down === true,
    expires: now + LIFE,
  };
  const previous = uiState.squadPings.find((p) => p.id === ping.id);
  // The sender sees a marker immediately. Replace it when the host confirms
  // the point, without playing the acknowledgement twice.
  if (!previous || previous.down !== ping.down || previous.expires - now < LIFE - 1)
    playSquadPing(ping.down, ping.x - (world.with('isLocalPlayer').first?.position.x ?? ping.x));
  uiState.squadPings = [...uiState.squadPings.filter((p) => p.id !== ping.id), ping];
}

export function expirePings() {
  if (!uiState.squadPings.length) return;
  const now = performance.now() / 1000;
  if (uiState.squadPings.some((p) => p.expires <= now))
    uiState.squadPings = uiState.squadPings.filter((p) => p.expires > now);
}

function mark(p: Entity) {
  const id = p.isLocalPlayer ? getLocalConnectionId() : p.connectionId;
  if (!id || p.away || p.isDiving || !p.health) return;
  const last = sentAt.get(p);
  const now = performance.now() / 1000;
  const down = p.health.current <= 0;
  // The first call for help can replace a recent rally marker immediately.
  if (
    last?.seat === id &&
    last.epoch === getEpoch() &&
    now - last.at < COOLDOWN &&
    (!down || last.down)
  )
    return;
  sentAt.set(p, { at: now, seat: id, epoch: getEpoch(), down });
  const data = { id, x: p.position.x, z: p.position.z, down };
  receivePing(data);
  return data;
}

/** Resolve remote requests from the host's authoritative pilot state. */
export function sharePing(p: Entity) {
  if (!uiState.isHost || !inCurrentRun()) return;
  const data = mark(p);
  if (data) emitParty('sync-game-event', { eventType: 'squad-ping', data });
}

export function pingSquad() {
  if (!uiState.isMultiplayer || !inCurrentRun() || uiState.dive) return;
  const me = world.with('isLocalPlayer').first;
  if (!me) return;
  // A local request to follow an ally works even while the network ping is
  // cooling down. Receiving another pilot's marker can never steer this ship.
  if (me.health && me.health.current <= 0 && !me.away) uiState.rescueTarget ??= '';
  if (uiState.isHost) sharePing(me);
  else if (mark(me)) emitParty('client-request', { reqType: 'squad-ping', data: {} });
}
