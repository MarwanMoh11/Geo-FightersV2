type Point = { x: number; z: number };
type Body = { position: Point };

const STRIDE = 65536;
// Forward half of the 3x3 neighborhood. The cell itself uses the previous
// link, so each unordered pair is visited at most once.
const FORWARD = [STRIDE, STRIDE + 1, 1, 1 - STRIDE];
const MAX_CANDIDATES = 24;
const MAX_CONTACTS = 6;

/**
 * A spatial hash with an intrusive list of array indices in each cell.
 * Index links survive position corrections until the next rebuild.
 */
export class HordeGrid<T extends Body> {
  private readonly size: number;
  private readonly heads = new Map<number, number>();
  private readonly bodies: T[] = [];
  private readonly previous: number[] = [];
  private readonly keys: number[] = [];

  constructor(size: number) {
    this.size = size;
  }

  private key(p: Point) {
    return Math.floor(p.x / this.size) * STRIDE + Math.floor(p.z / this.size);
  }

  clear() {
    this.heads.clear();
    this.bodies.length = 0;
  }

  add(body: T) {
    const i = this.bodies.length;
    const key = this.key(body.position);
    this.keys[i] = key;
    this.previous[i] = this.heads.get(key) ?? -1;
    this.heads.set(key, i);
    this.bodies.push(body);
  }

  /** Find the closest eligible body, including when the adjacent cells are empty. */
  nearest(p: Point, eligible: (body: T) => boolean): T | undefined {
    const size = this.size;
    const half = size * 0.5;
    const key = this.key(p);
    const offsetX = p.x - (Math.floor(p.x / size) * size + half);
    const offsetZ = p.z - (Math.floor(p.z / size) * size + half);
    const toEdge = half - Math.max(Math.abs(offsetX), Math.abs(offsetZ));
    let best = Infinity;
    let closest: T | undefined;
    // Search outward in square rings. A crowded cell can contain hundreds of
    // bodies, so test its minimum possible distance before walking the list.
    for (let ring = 0; ring <= 6 && (ring * 2 + 1) ** 2 <= this.bodies.length; ring++) {
      for (let x = -ring; x <= ring; x++) {
        const minX = Math.max(0, Math.abs(x * size - offsetX) - half);
        if (minX * minX >= best) continue;
        const step = Math.abs(x) === ring ? 1 : ring * 2;
        for (let z = -ring; z <= ring; z += step) {
          const minZ = Math.max(0, Math.abs(z * size - offsetZ) - half);
          if (minX * minX + minZ * minZ >= best) continue;
          let j = this.heads.get(key + x * STRIDE + z) ?? -1;
          while (j >= 0) {
            const body = this.bodies[j];
            const dx = body.position.x - p.x;
            const dz = body.position.z - p.z;
            const d = dx * dx + dz * dz;
            if (d < best && eligible(body)) {
              if (d === 0) return body;
              best = d;
              closest = body;
            }
            j = this.previous[j];
          }
        }
      }
      if (best <= (ring * size + toEdge) ** 2) return closest;
    }
    // Sparse map or only a handful of targets. Don't walk empty space.
    for (const body of this.bodies) {
      const dx = body.position.x - p.x;
      const dz = body.position.z - p.z;
      const d = dx * dx + dz * dz;
      if (d < best && eligible(body)) {
        best = d;
        closest = body;
      }
    }
    return closest;
  }

  /** Relax overlap without injecting velocity. The cell size is the desired spacing. */
  separate(dt: number) {
    // At 60 Hz each body moves 8/60 of the overlap. Both bodies move, so the
    // total remaining overlap after a pair update is (1 - 16/60)^(60 * dt).
    const fraction = 0.5 * (1 - (1 - 16 / 60) ** (60 * dt));
    const radiusSq = this.size * this.size;
    for (let i = 0; i < this.bodies.length; i++) {
      const a = this.bodies[i].position;
      let budget = MAX_CANDIDATES;
      let contacts = 0;
      for (let n = -1; n < FORWARD.length; n++) {
        let j = n < 0 ? this.previous[i] : (this.heads.get(this.keys[i] + FORWARD[n]) ?? -1);
        while (j >= 0 && budget > 0 && contacts < MAX_CONTACTS) {
          // Charge every candidate, including rejections. A burst of thousands
          // of spawns in one cell must still cost linear time.
          budget--;
          const b = this.bodies[j].position;
          const dx = a.x - b.x;
          const dz = a.z - b.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < radiusSq) {
            contacts++;
            const d = Math.sqrt(d2);
            const push = (this.size - d) * fraction;
            // Exact duplicate spawns have no normal. Split deterministically
            // along alternating axes without consuming the simulation RNG.
            const axis = (i + 3 * j) & 3;
            const px = d ? dx * (push / d) : axis === 0 ? push : axis === 2 ? -push : 0;
            const pz = d ? dz * (push / d) : axis === 1 ? push : axis === 3 ? -push : 0;
            a.x += px;
            a.z += pz;
            b.x -= px;
            b.z -= pz;
          }
          j = this.previous[j];
        }
        if (budget === 0 || contacts === MAX_CONTACTS) break;
      }
    }
  }
}
