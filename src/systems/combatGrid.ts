import type { Entity } from '../core/world';

const CELL = 2;
// 128² cells cover the whole pit. Larger maps can share a bucket across
// distant coordinates because the narrow phase always tests world positions.
const WIDTH = 128;
const MASK = WIDTH - 1;
function key(x: number, z: number) {
  return (x & MASK) * WIDTH + (z & MASK);
}
const BOSS_RADIUS = 3.15;

/**
 * Combat broad phase over enemy centers, rebuilt once before resolving hits.
 * Each query reuses its own output. A near() inside a sweep() handler is safe.
 * The next query of the same kind or rebuild() invalidates the previous result.
 */
export class CombatGrid {
  private readonly enemies: Entity[] = [];
  private readonly heads = new Int32Array(WIDTH * WIDTH);
  private readonly large: number[] = [];
  private maxRadius = 0.6;
  private next = new Int32Array(0);
  private radii = new Float64Array(0);
  private selected = new Int32Array(0);
  private times = new Float64Array(0);
  private readonly nearby: Entity[] = [];
  private readonly hits: Entity[] = [];

  rebuild(enemies: readonly Entity[]): void {
    // Grow on rebuild only. All projectile and chain queries reuse storage.
    if (this.next.length < enemies.length) {
      const capacity = Math.max(256, enemies.length * 2);
      this.next = new Int32Array(capacity);
      this.radii = new Float64Array(capacity);
      this.selected = new Int32Array(capacity);
      this.times = new Float64Array(capacity);
    }
    this.heads.fill(-1);
    this.maxRadius = 0.6;
    this.large.length = 0;
    this.nearby.length = 0;
    this.hits.length = 0;

    let count = 0;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (
        e.isICE ||
        !e.health ||
        !(e.health.current > 0) ||
        !Number.isFinite(e.position.x + e.position.z)
      )
        continue;
      const k = count++;
      this.enemies[k] = e;
      const r = e.isBoss ? BOSS_RADIUS : Math.max(0.6, (e.size ?? 1.5) * 0.3);
      this.radii[k] = r;
      // A single boss would inflate every bullet query to a 7-unit box.
      // Keep a short list of oversized targets, then use the grid normally
      // even in an all-elite wave.
      if (r > 1 && this.large.length < 8) {
        this.large.push(k);
        continue;
      }
      this.maxRadius = Math.max(this.maxRadius, r);
      const cell = key(Math.floor(e.position.x / CELL), Math.floor(e.position.z / CELL));
      this.next[k] = this.heads[cell];
      this.heads[cell] = k;
    }
    this.enemies.length = count;
  }

  private select(left: number, near: number, right: number, far: number): number {
    const minX = Math.floor(left / CELL);
    const minZ = Math.floor(near / CELL);
    const cols = Math.floor(right / CELL) - minX + 1;
    const rows = Math.floor(far / CELL) - minZ + 1;
    // Never visit a wrapped bucket twice. Very large effects also cost less
    // as one linear pass than by probing thousands of empty cells.
    if (cols >= WIDTH || rows >= WIDTH || cols * rows > this.enemies.length) {
      for (let i = 0; i < this.enemies.length; i++) this.selected[i] = i;
      return this.enemies.length;
    }
    let count = this.large.length;
    for (let i = 0; i < count; i++) this.selected[i] = this.large[i];
    for (let x = 0; x < cols; x++) {
      for (let z = 0; z < rows; z++) {
        const cell = key(minX + x, minZ + z);
        for (let i = this.heads[cell]; i >= 0; i = this.next[i]) this.selected[count++] = i;
      }
    }
    return count;
  }

  /** Living enemies whose centers are inside the requested disk. */
  near(x: number, z: number, radius: number): readonly Entity[] {
    const out = this.nearby;
    let count = 0;
    if (radius >= 0 && Number.isFinite(x + z + radius)) {
      const n = this.select(x - radius, z - radius, x + radius, z + radius);
      const r2 = radius * radius;
      for (let i = 0; i < n; i++) {
        const e = this.enemies[this.selected[i]];
        const dx = e.position.x - x;
        const dz = e.position.z - z;
        if (dx * dx + dz * dz <= r2 && !e.isICE && e.health && e.health.current > 0) {
          out[count++] = e;
        }
      }
    }
    out.length = count;
    return out;
  }

  /** First contact along the latest sweep as a fraction of the segment. */
  hitTime(index: number): number {
    return this.times[index];
  }

  /** A stationary segment tests orbital contact. Moving shots return entry order. */
  sweep(x0: number, z0: number, x1: number, z1: number, bulletRadius: number): readonly Entity[] {
    const hits = this.hits;
    if (bulletRadius < 0 || !Number.isFinite(x0 + z0 + x1 + z1 + bulletRadius)) {
      hits.length = 0;
      return hits;
    }
    const pad = bulletRadius + this.maxRadius + 1e-12;
    const n = this.select(
      Math.min(x0, x1) - pad,
      Math.min(z0, z1) - pad,
      Math.max(x0, x1) + pad,
      Math.max(z0, z1) + pad,
    );
    const vx = x1 - x0;
    const vz = z1 - z0;
    const lengthSq = vx * vx + vz * vz;
    let count = 0;
    let sorted = true;
    let last = 0;
    for (let i = 0; i < n; i++) {
      const k = this.selected[i];
      const enemy = this.enemies[k];
      const dx = enemy.position.x - x0;
      const dz = enemy.position.z - z0;
      const r = this.radii[k] + bulletRadius;
      const outside = dx * dx + dz * dz - r * r;
      let t = 0;
      if (outside > 1e-12) {
        const along = dx * vx + dz * vz;
        if (along <= 0) continue;
        const cross = dx * vz - dz * vx;
        const discriminant = r * r * lengthSq - cross * cross;
        if (discriminant < -1e-12 * lengthSq) continue;
        // The earlier root of |start + t*velocity - center|² = r².
        // Rationalizing it keeps shots starting next to a target stable.
        t = outside / (along + Math.sqrt(Math.max(0, discriminant)));
        if (t > 1 + 1e-12) continue;
        t = Math.min(t, 1);
      }
      // An earlier shot or a chained hit may already have killed this body.
      if (enemy.isICE || !enemy.health || !(enemy.health.current > 0)) continue;
      if (t < last) sorted = false;
      last = t;
      this.times[count] = t;
      hits[count++] = enemy;
    }
    hits.length = count;
    if (!sorted) this.sortHits(count);
    return hits;
  }

  // In-place heapsort bounds the cost of piercing an entire wave. The common
  // 0/1 hit case, stationary projectiles and already-ordered hits skip sorting.
  private sortHits(count: number) {
    for (let start = (count >> 1) - 1; start >= 0; start--) this.sift(start, count);
    for (let end = count - 1; end > 0; end--) {
      const t = this.times[end];
      const e = this.hits[end];
      this.times[end] = this.times[0];
      this.hits[end] = this.hits[0];
      this.times[0] = t;
      this.hits[0] = e;
      this.sift(0, end);
    }
  }

  private sift(root: number, end: number) {
    const times = this.times;
    const hits = this.hits;
    const t = times[root];
    const e = hits[root];
    let child = root * 2 + 1;
    while (child < end) {
      if (child + 1 < end && times[child] < times[child + 1]) child++;
      if (times[child] <= t) break;
      times[root] = times[child];
      hits[root] = hits[child];
      root = child;
      child = root * 2 + 1;
    }
    times[root] = t;
    hits[root] = e;
  }
}
