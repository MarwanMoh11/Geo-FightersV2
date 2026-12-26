import { getBlockingObstacles, getCurrentLevel, type Obstacle } from '../core/LevelData';

type Point = { x: number; z: number };
type Cover = {
  x: number;
  z: number;
  halfX: number;
  halfZ: number;
  corners: Point[];
};

const CELL = 4;
const ANTICIPATION = 3;
const EPS = 1e-7;
export const BOSS_CLEARANCE = 3.15;
const distance = (a: Point, b: Point) => Math.sqrt((a.x - b.x) ** 2 + (a.z - b.z) ** 2);

/** First crossing of a rectangle expanded by the actor radius. */
function crossing(b: Cover, start: Point, end: Point) {
  const { halfX, halfZ } = b;
  let x = start.x - b.x,
    z = start.z - b.z;
  const tx = end.x - b.x,
    tz = end.z - b.z;
  if (Math.abs(x) < halfX && Math.abs(z) < halfZ) {
    if (Math.abs(x) - halfX > Math.abs(z) - halfZ) x = x < 0 ? -halfX : halfX;
    else z = z < 0 ? -halfZ : halfZ;
  }
  if (
    (x <= -halfX && tx <= -halfX) ||
    (x >= halfX && tx >= halfX) ||
    (z <= -halfZ && tz <= -halfZ) ||
    (z >= halfZ && tz >= halfZ)
  )
    return Infinity;
  const dx = tx - x,
    dz = tz - z;
  let enter = 0,
    exit = 1;
  if (dx !== 0) {
    enter = Math.max(enter, ((dx > 0 ? -halfX : halfX) - x) / dx);
    exit = Math.min(exit, ((dx > 0 ? halfX : -halfX) - x) / dx);
  }
  if (dz !== 0) {
    enter = Math.max(enter, ((dz > 0 ? -halfZ : halfZ) - z) / dz);
    exit = Math.min(exit, ((dz > 0 ? halfZ : -halfZ) - z) / dz);
  }
  return enter + EPS < exit ? enter : Infinity;
}

/** Remaining path around one convex obstacle. A corner can reach a goal
 * directly or via one of its two neighbours. Bit 0 indexes x, bit 1 indexes z. */
function cost(b: Cover, i: number, goal: Point) {
  const c = b.corners[i];
  const x = (goal.x - b.x) * (i & 1 ? 1 : -1),
    z = (goal.z - b.z) * (i & 2 ? 1 : -1);
  if (x >= b.halfX || z >= b.halfZ) return distance(c, goal);
  const viaX = 2 * b.halfX + distance(b.corners[i ^ 1], goal);
  const viaZ = 2 * b.halfZ + distance(b.corners[i ^ 2], goal);
  if (z > -b.halfZ && x <= -b.halfX) return viaX;
  if (x > -b.halfX && z <= -b.halfZ) return viaZ;
  return Math.min(viaX, viaZ);
}

function tangent(b: Cover, p: Point, goal: Point) {
  const x = p.x - b.x,
    z = p.z - b.z;
  const sideX = x < 0 ? 0 : 1,
    sideZ = z < 0 ? 0 : 2;
  const dx = Math.abs(x) - b.halfX,
    dz = Math.abs(z) - b.halfZ;
  let a: number, c: number;
  if (dx >= -EPS && dz >= -EPS) {
    // Already at a corner. Pick the next tangent along either edge.
    a = (sideX ^ 1) + sideZ;
    c = sideX + (sideZ ^ 2);
  } else if (dx > dz) {
    a = sideX;
    c = a + 2;
  } else {
    a = sideZ;
    c = a + 1;
  }
  return distance(p, b.corners[a]) + cost(b, a, goal) <=
    distance(p, b.corners[c]) + cost(b, c, goal)
    ? b.corners[a]
    : b.corners[c];
}

/** Static maps have separated convex blockers with walkable gaps. Cache the
 * two possible tangents at each face, then use only nearby blockers for the
 * horde. A single boss looks farther ahead to avoid a long detour. */
export class PursuitMap {
  private readonly full: boolean;
  private readonly projected = { x: 0, z: 0 };
  private readonly boxes: Cover[] = [];
  private readonly cells: (Cover[] | undefined)[];
  private readonly stride: number;
  private readonly halfWidth: number;
  private readonly halfHeight: number;

  constructor(
    width: number,
    height: number,
    obstacles: readonly Obstacle[],
    radius: number,
    full = false,
  ) {
    this.full = full;
    this.halfWidth = width / 2;
    this.halfHeight = height / 2;
    this.stride = Math.ceil(width / CELL);
    const rows = Math.ceil(height / CELL);
    this.cells = full ? [] : new Array(this.stride * rows);
    for (const o of obstacles) {
      if (
        !o.blocking ||
        Math.abs(o.x) - o.width / 2 >= width / 2 ||
        Math.abs(o.z) - o.depth / 2 >= height / 2
      )
        continue;
      const halfX = o.width / 2 + radius,
        halfZ = o.depth / 2 + radius;
      // Extra clearance lets acceleration carry a body around the corner.
      const corners = Array.from({ length: 4 }, (_, i) => ({
        x: o.x + (i & 1 ? 1 : -1) * (halfX + 0.3),
        z: o.z + (i & 2 ? 1 : -1) * (halfZ + 0.3),
      }));
      const box = { x: o.x, z: o.z, halfX, halfZ, corners };
      this.boxes.push(box);
      if (full) continue;
      const left = Math.max(0, Math.floor((o.x - halfX - ANTICIPATION + width / 2) / CELL));
      const right = Math.min(
        this.stride - 1,
        Math.floor((o.x + halfX + ANTICIPATION + width / 2) / CELL),
      );
      const near = Math.max(0, Math.floor((o.z - halfZ - ANTICIPATION + height / 2) / CELL));
      const far = Math.min(rows - 1, Math.floor((o.z + halfZ + ANTICIPATION + height / 2) / CELL));
      for (let z = near; z <= far; z++)
        for (let x = left; x <= right; x++) {
          (this.cells[z * this.stride + x] ??= []).push(box);
        }
    }
  }

  /** Use the result immediately. A projected goal reuses this map's scratch. */
  toward(p: Point, goal: Point): Point {
    const list = this.full
      ? this.boxes
      : this.cells[
          Math.floor((p.x + this.halfWidth) / CELL) +
            Math.floor((p.z + this.halfHeight) / CELL) * this.stride
        ];
    if (!list) return goal;
    // A pilot hugging a wall may be inside the boss's clearance. Project
    // the destination for both intersection and tangent cost calculations.
    if (this.full)
      for (const b of list) {
        const dx = goal.x - b.x,
          dz = goal.z - b.z;
        if (Math.abs(dx) >= b.halfX || Math.abs(dz) >= b.halfZ) continue;
        this.projected.x = goal.x;
        this.projected.z = goal.z;
        if (Math.abs(dx) - b.halfX > Math.abs(dz) - b.halfZ)
          this.projected.x = b.x + (dx < 0 ? -1 : 1) * (b.halfX + EPS);
        else this.projected.z = b.z + (dz < 0 ? -1 : 1) * (b.halfZ + EPS);
        goal = this.projected;
        break;
      }
    let first = Infinity;
    let obstacle: Cover | undefined;
    for (let i = 0; i < list.length; i++) {
      const t = crossing(list[i], p, goal);
      if (t < first) {
        first = t;
        obstacle = list[i];
      }
    }
    return obstacle ? tangent(obstacle, p, goal) : goal;
  }
}

let obstacles: Obstacle[] | undefined;
let horde: PursuitMap, boss: PursuitMap;
export function pursuitMap(actor: 'boss' | 'enemy' = 'enemy') {
  const current = getBlockingObstacles();
  if (current !== obstacles) {
    obstacles = current;
    const { mapWidth, mapHeight } = getCurrentLevel();
    horde = new PursuitMap(mapWidth, mapHeight, current, 0.5);
    boss = new PursuitMap(mapWidth, mapHeight, current, BOSS_CLEARANCE, true);
  }
  return actor === 'boss' ? boss : horde;
}
