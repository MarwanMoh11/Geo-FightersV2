import {
  RingGeometry,
  Mesh,
  MeshBasicMaterial,
  AdditiveBlending,
  type Group,
  type Scene,
} from 'three';
import { world } from '../core/world';
import { uiState, announce } from '../core/UIState.svelte';
import { playLevelUp } from '../core/audio';
import { getGameTime } from './ChestSystem';
import { livingPlayers, choosing, awardCredits } from './CombatPlayers';
import { beacon, removeSignal } from './arenaSignals';
import { deployUplink, freshUplink, tickUplink, UPLINK_RADIUS, type UplinkState } from './uplink';

let state = freshUplink();
let site: Group | undefined;
let progressRing: Mesh | undefined;
let displayCycle = 0;

function clearMarker() {
  if (site) removeSignal(site);
  site = progressRing = undefined;
  uiState.uplink = null;
}
export function resetUplink() {
  clearMarker();
  state = freshUplink();
  displayCycle = 0;
  uiState.uplinksSecured = 0;
}

function draw(scene: Scene, time: number, quiet = false) {
  const target = state.target;
  if (!target) {
    if (site) clearMarker();
    return;
  }
  if (!site || displayCycle !== state.cycle) {
    clearMarker();
    displayCycle = state.cycle;
    site = beacon(scene, target.x, target.z, 0x62ffb4);
    for (const [outer, inner, opacity] of [
      [UPLINK_RADIUS, 0, 0.09],
      [UPLINK_RADIUS, UPLINK_RADIUS - 0.075, 0.8],
    ]) {
      const ring = new Mesh(
        new RingGeometry(inner, outer, 80),
        new MeshBasicMaterial({
          color: 0x48ffa1,
          transparent: true,
          opacity,
          depthWrite: false,
          blending: AdditiveBlending,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.06;
      ring.renderOrder = 5;
      site.add(ring);
    }
    progressRing = new Mesh(
      new RingGeometry(UPLINK_RADIUS - 0.34, UPLINK_RADIUS - 0.14, 100, 1, Math.PI / 2),
      new MeshBasicMaterial({
        color: 0xbaffcd,
        transparent: true,
        opacity: 0.97,
        depthWrite: false,
      }),
    );
    progressRing.rotation.x = -Math.PI / 2;
    progressRing.position.y = 0.09;
    progressRing.renderOrder = 6;
    site.add(progressRing);
    if (!quiet) announce('UPLINK OPEN · HOLD THE GREEN RING');
  }
  site.children[2].rotation.y = time * 1.8;
  site.children[2].position.y = 1.25 + Math.sin(time * 3) * 0.14;
  const percent = Math.max(0, Math.min(100, Math.floor(target.progress * 100)));
  progressRing?.geometry.setDrawRange(0, percent * 6);
  const seconds = Math.max(0, Math.ceil(target.until - time));
  const previous = uiState.uplink;
  if (
    !previous ||
    previous.percent !== percent ||
    previous.seconds !== seconds ||
    previous.count !== target.occupied
  ) {
    uiState.uplink = { x: target.x, z: target.z, seconds, percent, count: target.occupied };
  }
}

function outcome(success: boolean) {
  if (!success) {
    announce('UPLINK EXPIRED');
    return;
  }
  uiState.uplinksSecured = state.secured;
  playLevelUp();
  announce('UPLINK SECURED · TEAM REPAIRED');
  // One payout per connected seat, never one per frame inside the circle.
  if (uiState.isMultiplayer && !uiState.isHost) return;
  for (const p of world.with('isPlayer', 'health')) {
    if (p.away || !p.health) continue;
    if (p.health.current <= 0) {
      p.health.current = Math.max(1, Math.round(p.health.max * 0.4));
      p.downedBy = undefined;
      p.downAnnounced = false;
      p.reviveProgress = 0;
      p.isDiving = false;
      p.invulnTimer = 2;
    } else {
      p.health.current = Math.min(p.health.max, p.health.current + 15);
    }
    if ((p.ultimateTime ?? 0) <= 0) {
      p.overcharge = Math.min(
        100,
        (p.isLocalPlayer ? uiState.overloadCharge : (p.overcharge ?? 0)) + 20,
      );
      if (p.isLocalPlayer) uiState.overloadCharge = p.overcharge;
    }
    awardCredits(p, 25);
  }
}

export function UplinkSystem(dt: number, scene: Scene) {
  const host = !uiState.isMultiplayer || uiState.isHost;
  const time = host ? getGameTime() : uiState.gameTime;
  if (host && livingPlayers.length) {
    deployUplink(state, time, livingPlayers[state.cycle % livingPlayers.length].position);
    const target = state.target;
    if (target) {
      let count = 0;
      for (const p of livingPlayers) {
        if (p.isDiving || choosing(p) || (p.isLocalPlayer && uiState.breach)) continue;
        if ((p.position.x - target.x) ** 2 + (p.position.z - target.z) ** 2 <= UPLINK_RADIUS ** 2)
          count++;
      }
      const result = tickUplink(state, time, dt, count);
      if (result) outcome(result === 'captured');
    }
  }
  if (state.target || site) draw(scene, time);
}

export function captureUplink(): UplinkState | undefined {
  if (!state.cycle) return;
  const t = state.target;
  return {
    cycle: state.cycle,
    secured: state.secured,
    target: t && { ...t, x: +t.x.toFixed(2), z: +t.z.toFixed(2), progress: +t.progress.toFixed(4) },
  };
}

export function applyUplink(
  value: UplinkState | undefined,
  scene: Scene,
  time: number,
  quiet: boolean,
) {
  if (
    !value ||
    !Number.isInteger(value.cycle) ||
    value.cycle < state.cycle ||
    !Number.isInteger(value.secured) ||
    value.secured < state.secured ||
    value.secured > value.cycle
  )
    return;
  const t = value.target;
  if (
    t &&
    (![t.x, t.z, t.until, t.progress, t.occupied].every(Number.isFinite) ||
      Math.abs(t.x) > 70 ||
      Math.abs(t.z) > 70 ||
      t.progress < 0 ||
      t.progress > 1 ||
      t.occupied < 0 ||
      t.occupied > 4 ||
      t.until > time + 25)
  )
    return;
  const ended = state.target && !t;
  const captured = value.secured > state.secured;
  state = { cycle: value.cycle, secured: value.secured, target: t && { ...t } };
  uiState.uplinksSecured = state.secured;
  if (ended && !quiet) outcome(captured);
  draw(scene, time, quiet);
}
