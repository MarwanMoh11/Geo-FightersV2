import { getBlockingObstacles, getCurrentLevel, type Obstacle } from '../core/LevelData';

// Keep local substeps, host movement validation and interpolated avatars
// at the same distance from cover.
export const PLAYER_RADIUS = 0.8;
export const BOSS_RADIUS = 1.2;
type Point = { x: number; z: number };
type Bounds = { left: number; right: number; near: number; far: number };

const CELL_SIZE = 8;
const STRIDE = 65536;

function cell(x: number, z: number) {
  return Math.floor(x / CELL_SIZE) * STRIDE + Math.floor(z / CELL_SIZE);
}

/**
 * Sweep a disk along a shot's path. The expanded box gives the first possible
 * contact. At its rounded corners the segment must also reach the corner disk.
 */
function wallTime(x: number, z: number, end: Point, r: number, wall: Bounds): number {
  const { left, right, near, far } = wall;
  if (
    Math.max(x, end.x) <= left - r ||
    Math.min(x, end.x) >= right + r ||
    Math.max(z, end.z) <= near - r ||
    Math.min(z, end.z) >= far + r
  )
    return Infinity;

  const dx = end.x - x;
  const dz = end.z - z;
  let enter = 0;
  let exit = 1;
  if (dx !== 0) {
    enter = Math.max(enter, ((dx > 0 ? left - r : right + r) - x) / dx);
    exit = Math.min(exit, ((dx > 0 ? right + r : left - r) - x) / dx);
  }
  if (dz !== 0) {
    enter = Math.max(enter, ((dz > 0 ? near - r : far + r) - z) / dz);
    exit = Math.min(exit, ((dz > 0 ? far + r : near - r) - z) / dz);
  }
  if (enter >= exit) return Infinity;

  const hitX = x + dx * enter;
  const hitZ = z + dz * enter;
  if ((hitX >= left && hitX <= right) || (hitZ >= near && hitZ <= far)) return enter;

  const cx = (hitX < left ? left : right) - x;
  const cz = (hitZ < near ? near : far) - z;
  const outside = cx * cx + cz * cz - r * r;
  if (outside < 0) return 0;
  const along = cx * dx + cz * dz;
  if (along <= 0) return Infinity;
  const cross = cx * dz - cz * dx;
  const discriminant = r * r * (dx * dx + dz * dz) - cross * cross;
  if (discriminant <= 0) return Infinity;
  // Rationalized earlier root avoids cancellation when starting at the edge.
  const t = outside / (along + Math.sqrt(discriminant));
  return t < 1 ? t : Infinity;
}

/** Static broad phase. Rebuild only on a level change, including a level reset. */
export class ArenaCollision {
  private readonly walls: Bounds[] = [];
  private readonly cells = new Map<number, Bounds[]>();
  private readonly padding: number;

  constructor(obstacles: readonly Obstacle[], padding: number) {
    this.padding = padding;
    for (const obstacle of obstacles) {
      const halfW = obstacle.width / 2;
      const halfD = obstacle.depth / 2;
      const wall = {
        left: obstacle.x - halfW,
        right: obstacle.x + halfW,
        near: obstacle.z - halfD,
        far: obstacle.z + halfD,
      };
      this.walls.push(wall);
      const x0 = Math.floor((wall.left - padding) / CELL_SIZE);
      const x1 = Math.floor((wall.right + padding) / CELL_SIZE);
      const z0 = Math.floor((wall.near - padding) / CELL_SIZE);
      const z1 = Math.floor((wall.far + padding) / CELL_SIZE);
      for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) {
          const key = x * STRIDE + z;
          const bucket = this.cells.get(key);
          if (bucket) bucket.push(wall);
          else this.cells.set(key, [wall]);
        }
      }
    }
  }

  private wallTime(x: number, z: number, end: Point, radius: number): number {
    const key = cell(x, z);
    // A long shot can cross a wall without either endpoint being in its cell.
    const candidates =
      radius <= this.padding && cell(end.x, end.z) === key ? this.cells.get(key) : this.walls;
    if (!candidates) return Infinity;
    let first = Infinity;
    for (const wall of candidates) {
      first = Math.min(first, wallTime(x, z, end, radius, wall));
    }
    return first;
  }

  blocksShot(x: number, z: number, end: Point, radius: number): boolean {
    return this.wallTime(x, z, end, radius) !== Infinity;
  }

  /** Keep the part of a shot's path before cover for this frame's combat sweep. */
  clipShot(x: number, z: number, end: Point, radius: number): boolean {
    const t = this.wallTime(x, z, end, radius);
    if (t === Infinity) return false;
    end.x = x + (end.x - x) * t;
    end.z = z + (end.z - z) * t;
    return true;
  }

  resolve(position: Point, radius: number): void {
    const candidates =
      radius <= this.padding ? this.cells.get(cell(position.x, position.z)) : this.walls;
    if (!candidates) return;
    for (const wall of candidates) {
      const x = position.x;
      const z = position.z;
      const dx = Math.max(wall.left - x, x - wall.right);
      const dz = Math.max(wall.near - z, z - wall.far);
      if (dx >= radius || dz >= radius) continue;

      if (dx > 0 && dz > 0) {
        // Outside a corner, push along its normal so sliding stays smooth.
        const distanceSq = dx * dx + dz * dz;
        if (distanceSq >= radius * radius) continue;
        const push = radius / Math.sqrt(distanceSq) - 1;
        position.x += (x < wall.left ? -dx : dx) * push;
        position.z += (z < wall.near ? -dz : dz) * push;
      } else if (dx > dz) {
        // Includes spawns inside solid cover. Exit through the nearest face.
        position.x = wall.left - x > x - wall.right ? wall.left - radius : wall.right + radius;
      } else {
        position.z = wall.near - z > z - wall.far ? wall.near - radius : wall.far + radius;
      }
    }
  }
}

let lastObstacles: Obstacle[] | undefined;
let active: ArenaCollision;

/** Level changes replace the blocking list. Local and network movement,
 * projectile sweeps and attack previews all use the same static wall index. */
export function arenaWalls() {
  const obstacles = getBlockingObstacles();
  if (obstacles !== lastObstacles) {
    active = new ArenaCollision(obstacles, BOSS_RADIUS);
    lastObstacles = obstacles;
  }
  return active;
}

export function constrainPosition(p: Point, radius: number, walls = arenaWalls()) {
  const level = getCurrentLevel();
  const limitX = level.mapWidth / 2 - radius;
  const limitZ = level.mapHeight / 2 - radius;
  p.x = Math.max(-limitX, Math.min(limitX, p.x));
  p.z = Math.max(-limitZ, Math.min(limitZ, p.z));
  walls.resolve(p, radius);
}
