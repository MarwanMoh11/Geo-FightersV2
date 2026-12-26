import { Vector3, type Camera } from 'three';
import { world } from '../core/world';
import { uiState } from '../core/UIState.svelte';
import { expirePings } from './SquadPing';
import { getBreachPois } from './BreachSystem';
import { getEventPois } from './MapEventSystem';
import { vaultPoi } from './AnomalySystem';

export interface Poi {
  x: number;
  z: number;
  label: string;
  color: string;
  maxDist: number;
  radius?: number;
}

type Rect = { left: number; top: number; right: number; bottom: number };
type Anchor = Rect & {
  el: HTMLElement;
  halfWidth: number;
  halfHeight: number;
  placed: boolean;
  direction: number;
};
const anchors = new Map<string, Anchor>();
const point = new Vector3();
const downed = new Map<string, Vector3>();
const occupied: Rect[] = [];
const pilots = Array.from({ length: 4 }, () => ({ left: 0, top: 0, right: 0, bottom: 0 }));
let panels: Rect[] = [];
let frame: Rect | undefined;
let nextSearch = 0;

/** Reserve the actual panel footprints, including full late-game loadouts,
 * notches and mirrored controls. Read layout only when the UI changes, never
 * from the animation loop. The numeric HUD ticks don't change the structure. */
export function watchHud(root: HTMLElement) {
  const game = root.parentElement!;
  const selector =
    '.hud-top>*,.squad>*,.loadout,.evo-hint,.objective,.banner,.breach-prompt,.ping-btn,.overload-btn,.fps-container,.toast,.coach-card';
  let blocks: Element[] = [];
  const sizes = new ResizeObserver(() => {
    const rect = root.getBoundingClientRect();
    const css = getComputedStyle(root);
    frame = {
      left: rect.left + parseFloat(css.paddingLeft),
      top: rect.top + parseFloat(css.paddingTop),
      right: rect.right - parseFloat(css.paddingRight),
      bottom: rect.bottom - parseFloat(css.paddingBottom),
    };
    panels = blocks.map((el) => el.getBoundingClientRect()).filter((b) => b.width && b.height);
  });
  function refresh() {
    sizes.disconnect();
    blocks = Array.from(game.querySelectorAll(selector));
    sizes.observe(root);
    for (const el of blocks) sizes.observe(el);
  }
  function hasPanel(nodes: NodeList) {
    for (const n of nodes)
      if (n instanceof HTMLElement && (n.matches(selector) || n.querySelector(selector)))
        return true;
    return false;
  }
  const structure = new MutationObserver((changes) => {
    if (changes.some((c) => hasPanel(c.addedNodes) || hasPanel(c.removedNodes))) refresh();
  });
  structure.observe(game, { childList: true, subtree: true });
  refresh();
  return {
    destroy() {
      structure.disconnect();
      sizes.disconnect();
      panels = [];
      occupied.length = 0;
      downed.clear();
      frame = undefined;
    },
  };
}

/** Svelte owns markup and lifecycle. Only the tiny projected labels move
 * with the camera. Their dimensions change on orientation, text or edge mode. */
export function locate(el: HTMLElement, key: string) {
  const anchor: Anchor = {
    el,
    halfWidth: 42,
    halfHeight: 11,
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    placed: false,
    direction: -1,
  };
  const size = new ResizeObserver(([entry]) => {
    const box = entry.borderBoxSize[0];
    if (box?.inlineSize) {
      anchor.halfWidth = Math.ceil(box.inlineSize / 2);
      anchor.halfHeight = Math.ceil(box.blockSize / 2);
    } else if (key === 'self') {
      anchor.halfWidth = 7;
      anchor.halfHeight = 6;
    }
  });
  size.observe(el.firstElementChild!);
  anchors.set(key, anchor);
  return {
    destroy() {
      size.disconnect();
      if (anchors.get(key) === anchor) anchors.delete(key);
    },
  };
}

export function resetWayfinding() {
  uiState.waypoint = null;
  uiState.squadPings = [];
  nextSearch = 0;
}

function nearestObjective(origin: Vector3) {
  // One optional detour at a time. Always prioritise the time-limited uplink,
  // team calls and defence of downed pilots over loot.
  if (
    uiState.bossHealth.active ||
    uiState.uplink ||
    uiState.squadPings.length ||
    uiState.party.some((p) => p.dead && !p.away)
  ) {
    uiState.waypoint = null;
    return;
  }
  let best = Infinity;
  let choice: Poi | null = null;
  function trySite(site: Poi, priority: number) {
    const dist = (site.x - origin.x) ** 2 + (site.z - origin.z) ** 2;
    if (dist > site.maxDist ** 2 || dist < 2 ** 2) return;
    const value = dist * priority;
    if (value < best) {
      choice = site;
      best = value;
    }
  }
  for (const chest of world.with('isChest', 'position')) {
    trySite(
      { x: chest.position.x, z: chest.position.z, label: 'Chest', color: '#ffe183', maxDist: 56 },
      0.2,
    );
  }
  for (const event of getEventPois()) trySite(event, 0.25);
  const vault = vaultPoi();
  if (vault) trySite(vault, 0.12);
  for (const door of getBreachPois()) trySite(door, 2);
  if (JSON.stringify(choice) !== JSON.stringify(uiState.waypoint)) uiState.waypoint = choice;
}

let width = 0,
  height = 0,
  small = false;
const bearings = [
  'right',
  'lower right',
  'below',
  'lower left',
  'left',
  'upper left',
  'above',
  'upper right',
];

/** Find the closest free slot in the preferred column. If an entire side
 * is blocked by a panel or several teammates, also try its outside corners.
 * A full lobby has at most four pilots and four simultaneous pings. */
function fit(tag: Anchor, x: number, y: number) {
  const w = tag.halfWidth + 4,
    h = tag.halfHeight + 4;
  const minX = Math.ceil(frame?.left ?? 0) + w + 3,
    maxX = Math.floor(frame?.right ?? width) - w - 3;
  const minY = Math.ceil(frame?.top ?? 0) + h + 3,
    maxY = Math.floor(frame?.bottom ?? height) - h - 3;
  const ax = Math.round(Math.min(maxX, Math.max(minX, x)));
  const ay = Math.round(Math.min(maxY, Math.max(minY, y)));
  let best = Infinity;
  function column(cx: number) {
    if (cx < minX || cx > maxX || (ax - cx) ** 2 >= best) return;
    for (let step = -1; step <= 1; step += 2) {
      let cy = ay;
      while (cy >= minY && cy <= maxY) {
        const score = (cx - ax) ** 2 + (cy - ay) ** 2;
        if (score >= best) break;
        let next = cy;
        for (const b of occupied) {
          if (cx + w <= b.left || cx - w >= b.right || cy + h <= b.top || cy - h >= b.bottom)
            continue;
          next = step > 0 ? Math.ceil(b.bottom + h) : Math.floor(b.top - h);
          break;
        }
        if (next === cy) {
          best = score;
          tag.left = cx - tag.halfWidth;
          tag.right = cx + tag.halfWidth;
          tag.top = cy - tag.halfHeight;
          tag.bottom = cy + tag.halfHeight;
          break;
        }
        cy = next;
      }
    }
  }
  column(ax);
  if (best > 0) {
    for (const b of occupied) {
      column(Math.floor(b.left - w));
      column(Math.ceil(b.right + w));
    }
  }
  return Number.isFinite(best);
}

function place(
  camera: Camera,
  anchor: Anchor | undefined,
  x: number,
  z: number,
  lift: number,
  mode: 'tag' | 'local' | 'boss' = 'tag',
  y = 1,
  radius = 0,
) {
  if (!anchor) return;
  const el = anchor.el;
  point.set(x, y, z).project(camera);
  const flip = point.z > 1 ? -1 : 1;
  const cx = width / 2,
    cy = height / 2;
  const dx = point.x * cx * flip,
    dy = -point.y * cy * flip;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
  const outside =
    flip < 0 ||
    cx + dx < (frame?.left ?? 0) ||
    cx + dx > (frame?.right ?? width) ||
    cy + dy < (frame?.top ?? 0) ||
    cy + dy > (frame?.bottom ?? height);
  // Compare against the camera first, not the inset used to place a tag. A
  // boss just inside the screen is its own most useful directional cue.
  if (mode === 'boss' && !outside) return;
  const local = mode === 'local';
  if (local) {
    // Project the rig's two-unit wingspan into CSS pixels. Leave a small gap
    // around the wings at every zoom, even with a low-resolution render target.
    const depth = -point.set(x, y, z).applyMatrix4(camera.matrixWorldInverse).z;
    const size = Math.max(
      28,
      Math.round((width * camera.projectionMatrix.elements[0]) / depth) + 8,
    );
    if (el.style.getPropertyValue('--self-size') !== size + 'px')
      el.style.setProperty('--self-size', size + 'px');
    if (el.style.getPropertyValue('--self-lift') !== lift + 'px')
      el.style.setProperty('--self-lift', lift + 'px');
  }
  // Helpers for teammates and objectives covered by a panel should indicate
  // direction too. Keep the boss cue strictly tied to leaving the viewport.
  let edge = !local && outside;
  if (!outside && mode === 'tag') {
    for (const b of panels) {
      if (cx + dx > b.left && cx + dx < b.right && cy + dy > b.top && cy + dy < b.bottom) {
        edge = true;
        break;
      }
    }
  }
  const scale = edge
    ? Math.min(1, cx / Math.max(1, Math.abs(dx)), cy / Math.max(1, Math.abs(dy)))
    : 1;
  if (radius && !edge) {
    // Lift from the projected rim at any zoom, preserving the true bearing
    // and visibility of the center when the objective leaves the screen.
    point.set(x, 0, z - radius).project(camera);
    lift += Math.max(0, dy + point.y * cy);
  }
  let px = cx + dx * scale,
    py = cy + dy * scale - (edge ? 0 : lift);
  if (local) {
    anchor.left = px - anchor.halfWidth;
    anchor.right = px + anchor.halfWidth;
    anchor.top = py - anchor.halfHeight;
    anchor.bottom = py + anchor.halfHeight;
  } else {
    if (!fit(anchor, px, py)) return;
    px = anchor.left + anchor.halfWidth;
    py = anchor.top + anchor.halfHeight;
  }
  anchor.placed = true;
  occupied.push(anchor);
  // Keep the pointer on the real target while only its label yields to a
  // neighbouring pilot. An edge arrow moves together with its whole tag.
  const tx = edge ? px : Math.round(cx + dx);
  const ty = edge ? py : Math.round(cy + dy - lift);
  const offset = edge || local ? '' : px - tx + 'px ' + (py - ty) + 'px';
  if (el.style.getPropertyValue('--offset') !== offset) el.style.setProperty('--offset', offset);
  const transform = 'translate3d(' + tx + 'px,' + ty + 'px,0)';
  if (el.style.transform !== transform) el.style.transform = transform;
  if (el.hidden) el.hidden = false;
  if (el.classList.contains('edge') !== edge) el.classList.toggle('edge', edge);
  if (edge) {
    const angle = Math.round((Math.atan2(dy, dx) * 180) / Math.PI);
    if (el.style.getPropertyValue('--bearing') !== angle + 'deg')
      el.style.setProperty('--bearing', angle + 'deg');
    const west = Math.abs(angle) > 112;
    if (el.classList.contains('west') !== west) el.classList.toggle('west', west);
    if (mode === 'boss') {
      const direction = (Math.round(angle / 45) + 8) % 8;
      if (direction !== anchor.direction) {
        el.setAttribute('aria-label', 'Boss off screen, ' + bearings[direction]);
        anchor.direction = direction;
      }
    }
  }
}

export function WayfindingSystem(camera: Camera) {
  expirePings();
  const me = world.with('isLocalPlayer', 'position').first;
  if (!me) return;
  const now = performance.now();
  if (now >= nextSearch) {
    nextSearch = now + 280;
    nearestObjective(me.position);
  }
  if (!anchors.size) return;
  width = innerWidth;
  height = innerHeight;
  small = width < 720 || height < 500;
  camera.updateMatrixWorld();
  occupied.length = 0;
  for (const panel of panels) occupied.push(panel);
  // Never put a label on top of a ship, even when several pilots come
  // together for a revive. Reuse one rectangle per lobby seat.
  let seat = 0;
  for (const p of world.with('isPlayer', 'position')) {
    if (p.away || seat >= pilots.length) continue;
    point.copy(p.position).project(camera);
    if (point.z > 1) continue;
    const pilot = pilots[seat++];
    const x = ((point.x + 1) * width) / 2,
      y = ((1 - point.y) * height) / 2;
    const radius = small ? 15 : 27;
    pilot.left = x - radius;
    pilot.right = x + radius;
    pilot.top = y - radius * 0.7;
    pilot.bottom = y + radius * 0.5;
    occupied.push(pilot);
  }
  for (const anchor of anchors.values()) anchor.placed = false;
  const lift = small ? 25 : 32;
  if (uiState.isMultiplayer)
    place(camera, anchors.get('self'), me.position.x, me.position.z, lift, 'local', me.position.y);
  if (anchors.has('boss')) {
    const boss = world.with('isBoss', 'position').first;
    if (boss && boss.health && boss.health.current > 0) {
      const core = boss.transform?.userData.cache?.mesh_container;
      place(
        camera,
        anchors.get('boss'),
        boss.position.x,
        boss.position.z,
        0,
        'boss',
        boss.position.y + (core?.position.y ?? 0),
      );
    }
  }
  if (uiState.isMultiplayer) {
    downed.clear();
    for (const p of world.with('isPlayer', 'position')) {
      if (p.connectionId && !p.away && (p.health?.current ?? 1) <= 0)
        downed.set(p.connectionId, p.position);
      if (p.isLocalPlayer || !p.connectionId || p.away) continue;
      place(camera, anchors.get('pilot-' + p.connectionId), p.position.x, p.position.z, lift);
    }
    for (const ping of uiState.squadPings) {
      // Help calls follow the disabled ship. Rally markers stay on the
      // chosen point even if the sender moves on.
      let x = ping.x,
        z = ping.z;
      if (ping.down) {
        const owner = downed.get(ping.id);
        if (!owner) continue;
        x = owner.x;
        z = owner.z;
      }
      place(camera, anchors.get('ping-' + ping.id), x, z, -(small ? 24 : 32));
    }
  }
  const goal = uiState.uplink;
  if (goal) place(camera, anchors.get('uplink'), goal.x, goal.z, small ? 34 : 48);
  else if (uiState.waypoint) {
    const { x, z, radius } = uiState.waypoint;
    place(camera, anchors.get('poi'), x, z, radius ? 18 : small ? 26 : 34, 'tag', 1, radius);
  }
  for (const a of anchors.values()) if (!a.placed && !a.el.hidden) a.el.hidden = true;
}
