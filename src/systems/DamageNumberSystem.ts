/**
 * Keep damage readable without painting over the ship. Short bursts in a
 * small patch of the arena share one total. The pilot always owns slot zero,
 * even when an explosion would otherwise exhaust the entire label budget.
 */
import { Vector3, type Camera } from 'three';
import { isMotionReduced, shouldShowDamageNumbers } from '../core/SettingsManager';

type Variant = 'enemy' | 'player' | 'aoe';
interface Label {
  el: HTMLDivElement;
  position: Vector3;
  age: number;
  amount: number;
  critical: boolean;
  variant: Variant;
  dirty: boolean;
  shown: boolean;
}
const MAX = 22;
const labels: Label[] = [];
const projected = new Vector3();
const takenX = new Float32Array(MAX),
  takenY = new Float32Array(MAX);
let budget = MAX;
let mergeDistanceSq = 1.6;

export function initDamageNumbers() {
  if (labels.length || typeof document === 'undefined') return;
  const layer = document.createElement('div');
  layer.id = 'damage-number-layer';
  layer.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < MAX; i++) {
    const el = document.createElement('div');
    el.className = 'damage-number';
    el.style.display = 'none';
    layer.append(el);
    labels.push({
      el,
      position: new Vector3(),
      age: 0,
      amount: 0,
      critical: false,
      variant: 'enemy',
      dirty: false,
      shown: false,
    });
  }
  document.body.append(layer);
}

function show(label: Label, visible: boolean) {
  if (label.shown === visible) return;
  label.shown = visible;
  label.el.style.display = visible ? 'block' : 'none';
}

export function spawnDamageNumber(
  position: Vector3,
  amount: number,
  variant: Variant = 'enemy',
  critical = false,
) {
  if (!labels.length || !shouldShowDamageNumbers() || !Number.isFinite(amount) || amount <= 0)
    return;
  const incoming = variant === 'player';
  let target = incoming ? labels[0] : undefined;
  if (!incoming) {
    for (let i = 1; i < budget; i++) {
      const label = labels[i];
      if (!label.amount) {
        target ??= label;
        continue;
      }
      if (label.age > 0.14) continue;
      const dx = label.position.x - position.x,
        dz = label.position.z - position.z;
      if (dx * dx + dz * dz > mergeDistanceSq) continue;
      label.amount += amount;
      label.critical ||= critical;
      label.dirty = true;
      return;
    }
  }
  if (!target) return;
  if (incoming && target.amount && target.age < 0.18) target.amount += amount;
  else target.amount = amount;
  target.position.copy(position);
  target.age = 0;
  target.variant = variant;
  target.critical = critical;
  target.dirty = true;
}

export function clearDamageNumbers() {
  for (const label of labels) {
    label.amount = 0;
    show(label, false);
  }
}

function paint(label: Label) {
  const { el, critical, variant } = label;
  const damage = Math.max(1, Math.round(label.amount));
  const text = variant === 'player' ? '-' + damage : critical ? damage + '!' : String(damage);
  const kind = 'damage-number ' + (critical ? 'crit' : variant + (damage >= 25 ? ' big' : ''));
  if (el.className !== kind) el.className = kind;
  if (el.textContent !== text) el.textContent = text;
  label.dirty = false;
}

export function DamageNumberSystem(dt: number, camera: Camera) {
  if (!labels.length) return;
  const w = window.innerWidth / 2,
    h = window.innerHeight / 2;
  const compact = Math.min(w, h) < 245;
  const reduced = isMotionReduced();
  const enabled = shouldShowDamageNumbers();
  budget = compact ? 10 : MAX;
  mergeDistanceSq = compact ? 5.2 : 1.8;
  let placed = 0;
  for (let i = 0; i < MAX; i++) {
    const label = labels[i];
    if (!label.amount) continue;
    const player = i === 0;
    label.age += dt;
    const t = label.age / (player ? 0.74 : 0.54);
    if (!enabled || i >= budget || t >= 1) {
      label.amount = 0;
      show(label, false);
      continue;
    }
    projected.copy(label.position);
    projected.y += 0.65;
    projected.project(camera);
    const x = (1 + projected.x) * w;
    // Pixel offset is stable at every zoom. Never cover the cockpit with a hit.
    const y = (1 - projected.y) * h - (player ? 42 : 12) - (reduced ? 0 : 21 * (1 - (1 - t) ** 2));
    let visible = projected.z <= 1 && x > 0 && x < w * 2 && y > 0 && y < h * 2;
    if (!player && Math.abs(x - w) < 27 && Math.abs(y - h) < 24) visible = false;
    for (let j = 0; visible && j < placed; j++) {
      if (Math.abs(x - takenX[j]) < 36 && Math.abs(y - takenY[j]) < 19) visible = false;
    }
    show(label, visible);
    if (!visible) continue;
    takenX[placed] = x;
    takenY[placed++] = y;
    if (label.dirty) paint(label);
    const scale = reduced ? 1 : 1 + 0.13 * Math.max(0, 1 - t * 5);
    label.el.style.transform =
      'translate(-50%, -50%) translate(' +
      Math.round(x) +
      'px,' +
      Math.round(y) +
      'px) scale(' +
      scale +
      ')';
    label.el.style.opacity = String(Math.min(1, (1 - t) * 2.7));
  }
}
