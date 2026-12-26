import {
  DynamicDrawUsage,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  type Scene,
  type Vector3,
} from 'three';
import { areFlashesReduced, isMotionReduced } from './SettingsManager';
import { WEAPONS } from './WeaponRegistry';
import { publishInstances } from './instances';
import { bakeShot } from './projectileArt';
import { world, type Entity } from './world';

// The hue, dark facets, bright edges, halo and fading wake are vertex data.
// Normal blending keeps crossing volleys from adding up to white. No lights,
// shadow maps, post processing or trail particles are required for legibility.
const paint = new MeshBasicMaterial({
  vertexColors: true,
  transparent: true,
  depthWrite: false,
  toneMapped: false,
  fog: false,
  side: DoubleSide,
  forceSinglePass: true,
});
// The same shader with its own opacity. Keep enemy tips, mines, orbitals
// and pulse boundaries at full strength even during a squad-wide salvo.
const volley = paint.clone();
const localPilot = world.with('isLocalPlayer');
let crowding = 0;
const root = new Group();
root.name = 'arena-projectiles';
const pose = new Matrix4();
type Art = ReturnType<typeof bakeShot> & { batch: InstancedMesh };
const catalogue = new Map<string, Art>();
const emptyCache = Object.freeze({});

function allocate(geometry: Art['geometry'], capacity: number) {
  const id = geometry.name;
  const def = WEAPONS[id];
  const moving =
    id === 'flux_echo' ||
    (def?.baseSpeed > 0 &&
      def.category !== 'orbit' &&
      id !== 'shard_mines' &&
      id !== 'fission_lattice');
  const batch = new InstancedMesh(geometry, moving ? volley : paint, capacity);
  batch.name = 'shots-' + geometry.name;
  batch.renderOrder = geometry.name.endsWith('_bolt') ? 10 : 8;
  batch.instanceMatrix.setUsage(DynamicDrawUsage);
  batch.frustumCulled = false;
  publishInstances(batch, 0);
  return batch;
}

/** Grow only at a new high-water mark. An InstancedMesh owns its matrix
 * buffer. Disposing it releases that buffer but leaves shared art intact. */
function grow(art: Art) {
  const old = art.batch;
  const next = allocate(art.geometry, old.count * 2);
  next.instanceMatrix.array.set(old.instanceMatrix.array);
  next.count = old.count;
  old.removeFromParent();
  old.dispose();
  root.add(next);
  art.batch = next;
  return next;
}

function artwork(name: string, color: number) {
  let art = catalogue.get(name);
  if (!art) {
    const baked = bakeShot(name, color);
    const batch = allocate(baked.geometry, 16);
    art = { ...baked, batch };
    catalogue.set(name, art);
    root.add(batch);
  }
  return art;
}

// Direct uses outside the main arena are normal drawable meshes. In the
// arena their transform still belongs to physics, aiming and the network.
class Shot extends Mesh {
  readonly art: Art;
  angle = 0;
  life = 0;
  constructor(art: Art) {
    super(art.geometry, paint);
    this.art = art;
    this.userData.cache = emptyCache;
  }
}

// A stationary pulse is consumed by collision on its very first tick. Keep
// the range marks briefly after impact. Volley bonuses at the same origin
// share one trace, so standing in a co-op group never stacks opaque rings.
const pulses: Shot[] = [];
function holdPulse(this: Shot) {
  if (this.layers.mask === 0 || !this.visible || pulses.length >= 12) return;
  for (const p of pulses)
    if (p.art === this.art && p.position.distanceToSquared(this.position) < 0.09) return;
  this.life = 0.22;
  pulses.push(this);
}

function size(value: number, base: number) {
  // A small contact must still cover a pixel at low phone resolution. Area
  // and duration upgrades should never turn a bright core into a screen fill.
  const n = value / base;
  return Number.isFinite(n) ? Math.sqrt(Math.max(0.64, Math.min(1.72, n))) : 1;
}

export function createCustomProjectileMesh(
  weaponId: string,
  color: number,
  width: number,
  length: number,
  dir?: Vector3,
): Object3D {
  // The enemy factory and snapshot mirrors currently share the rail id.
  // Keep hostile red and pink tips distinct from the friendly green needle.
  const hostile = weaponId === 'smart_rail_needles' && (color === 0xff3333 || color === 0xff44aa);
  const def = Object.hasOwn(WEAPONS, weaponId) ? WEAPONS[weaponId] : undefined;
  const name = hostile
    ? color === 0xff3333
      ? 'boss_bolt'
      : 'hostile_bolt'
    : (def?.id ?? (weaponId === 'flux_echo' ? 'flux_echo' : 'fallback'));
  const shot = new Shot(artwork(name, color));
  shot.name = 'proj_' + weaponId;
  if (def?.baseSpeed === 0) {
    const area = width / def.bulletWidth;
    shot.scale.set(area, 1, area);
    shot.addEventListener('removed', holdPulse);
  } else if (!hostile && def && weaponId !== 'photon_curtain')
    shot.scale.set(size(width, def.bulletWidth), 1, size(length, def.bulletLength));
  if (dir) shot.rotation.y = Math.atan2(dir.x, dir.z);
  return shot;
}

/** Only decorative radial motifs spin. Position, facing and collision data
 * belong to the weapon systems, even on a returning or homing projectile. */
export function updateProjectileVisual(projectile: Entity, dt: number, _scene: Scene) {
  const shot = projectile.transform;
  if (!(shot instanceof Shot) || !shot.art.spin || isMotionReduced()) return;
  shot.angle = (shot.angle + shot.art.spin * dt) % (2 * Math.PI);
}

export function hideProjectiles() {
  root.removeFromParent();
  crowding = 0;
  volley.opacity = 1;
  pulses.length = 0;
  for (const layer of root.children as InstancedMesh[]) publishInstances(layer, 0);
}

function stamp(shot: Shot, pilot?: Vector3) {
  const art = shot.art;
  const batch = art.batch.count === art.batch.instanceMatrix.count ? grow(art) : art.batch;
  const a = shot.rotation.y + shot.angle,
    c = Math.cos(a),
    s = Math.sin(a);
  const p = shot.position,
    k = shot.scale;
  // In the heaviest fire, grow wakes from 9% size in the cockpit to 76%
  // just past four units. The actual pose and hit footprint never change.
  let scale = 1;
  if (pilot && crowding && batch.material === volley) {
    const dx = p.x - pilot.x,
      dz = p.z - pilot.z;
    const out = Math.max(0, Math.min(1, (dx * dx + dz * dz - 1) / 16));
    scale -= crowding * (0.91 - 0.67 * out * (2 - out));
  }
  const x = scale * k.x,
    z = scale * k.z;
  pose.set(c * x, 0, s * z, p.x, 0, k.y, 0, p.y, -s * x, 0, c * z, p.z, 0, 0, 0, 1);
  batch.setMatrixAt(batch.count++, pose);
}

/** One draw per active style across the whole party. Gather after movement,
 * collision, expiration and client smoothing, including late boss volleys.
 * Direct scene membership covers mirror-only rounds and manual effects too. */
export function renderProjectiles(scene: Scene, dt: number, arenaVisible = true) {
  // Co-op still simulates the main arena during a dive. Never replay its
  // stale pulse flashes when switching back to the pilot's camera.
  if (!arenaVisible) {
    if (root.parent) hideProjectiles();
    else pulses.length = 0;
    return;
  }
  const layers = root.children as InstancedMesh[];
  for (let i = 0; i < layers.length; i++) layers[i].count = 0;
  // Leave the first 18 shots unchanged. Ease through the next 64 so
  // grouped launches never make the whole screen pulse in unison.
  const me = localPilot.first;
  const pilot = me?.transform?.parent === scene ? me.position : undefined;
  const shots =
    world.count('isProjectile') - world.count('isEnemyProjectile') - world.count('isOrbital');
  const dense = Math.max(0, Math.min(1, (shots - 18) / 64));
  crowding = pilot ? crowding + (dense - crowding) * Math.min(1, dt * 8) : 0;
  volley.opacity = (1 - 0.22 * crowding) * (areFlashesReduced() ? 0.58 : 1);
  let live = false;
  const nodes = scene.children;
  for (let i = 0; i < nodes.length; i++) {
    const shot = nodes[i];
    if (!(shot instanceof Shot) || !shot.visible) continue;
    live = true;
    // The original mesh remains available to gameplay but only the instance
    // goes through WebGL. Do not set visible=false: orbitals own that flag.
    shot.layers.disableAll();
    stamp(shot, pilot);
  }
  for (let i = pulses.length - 1; i >= 0; i--) {
    const pulse = pulses[i];
    live = true;
    stamp(pulse);
    if (!isMotionReduced()) pulse.angle += pulse.art.spin * dt;
    pulse.life -= dt;
    if (pulse.life <= 0) {
      const last = pulses.pop()!;
      if (i < pulses.length) pulses[i] = last;
    }
  }
  if (!live) {
    if (root.parent === scene) hideProjectiles();
    return;
  }
  if (root.parent !== scene) scene.add(root);
  for (let i = 0; i < layers.length; i++) publishInstances(layers[i]);
}
