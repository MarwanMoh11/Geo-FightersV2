import { getBlockingObstacles, getCurrentLevel, type Obstacle } from '../core/LevelData';
import { world, type Entity } from '../core/world';
import { PLAYER_RADIUS } from './arenaCollision';
import { PursuitMap } from './pursuit';

// Leave a full unit of margin inside the revive circle for delayed poses.
const STOP_DISTANCE = 2;
const SWITCH_RATIO = 0.7;
const ahead = { x: 0, z: 0 };
let cover: Obstacle[] | undefined;
let routes: PursuitMap;

function rescueRoutes() {
  const obstacles = getBlockingObstacles();
  if (cover !== obstacles) {
    const { mapWidth, mapHeight } = getCurrentLevel();
    routes = new PursuitMap(mapWidth, mapHeight, obstacles, PLAYER_RADIUS, true);
    cover = obstacles;
  }
  return routes;
}

/** Called after a downed pilot requests help and releases the controls.
 * Keep the previous seat unless another rescuer is at least 30% closer. */
export function steerRescue(pilot: Entity, preferredSeat?: string): string {
  const { input, position } = pilot;
  if (!input || !pilot.health || pilot.health.current > 0) return '';
  input.x = input.y = 0;
  if (pilot.away) return '';

  let target: Entity | undefined;
  let best = Infinity;
  for (const p of world.with('isPlayer', 'position', 'health')) {
    if (
      p === pilot ||
      !p.connectionId ||
      p.connectionId === pilot.connectionId ||
      p.away ||
      p.isDiving ||
      p.terminalId ||
      p.breachPhase ||
      (p.health?.current ?? 0) <= 0
    )
      continue;
    const dx = p.position.x - position.x;
    const dz = p.position.z - position.z;
    const weight = p.connectionId === preferredSeat ? SWITCH_RATIO : 1;
    const score = (dx * dx + dz * dz) * weight * weight;
    if (score < best) {
      best = score;
      target = p;
    }
  }
  if (!target?.connectionId) return '';
  const goal = target.position;
  if ((goal.x - position.x) ** 2 + (goal.z - position.z) ** 2 > STOP_DISTANCE ** 2) {
    const map = rescueRoutes();
    let waypoint = map.toward(position, goal);
    if (waypoint !== goal) {
      // At the middle of a wall both sides can be equally short. Before
      // reversing for a moving teammate, check the route 150 ms ahead.
      const v = pilot.velocity;
      if (
        preferredSeat === target.connectionId &&
        (waypoint.x - position.x) * v.x + (waypoint.z - position.z) * v.z < 0
      ) {
        ahead.x = position.x + v.x * 0.15;
        ahead.z = position.z + v.z * 0.15;
        waypoint = map.toward(ahead, goal);
      }
      // A long detour to a server rack can itself cross a nearer pillar.
      waypoint = map.toward(position, waypoint);
    }
    const dx = waypoint.x - position.x;
    const dz = waypoint.z - position.z;
    const length = Math.hypot(dx, dz);
    if (length > 0) {
      input.x = dx / length;
      input.y = dz / length;
    }
  }
  return target.connectionId;
}
