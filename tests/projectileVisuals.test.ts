import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  NormalBlending,
  Scene,
  Vector3,
} from 'three';
import { getSettings, setSetting } from '../src/core/SettingsManager.ts';
import { WEAPONS } from '../src/core/WeaponRegistry.ts';
import { world } from '../src/core/world.ts';
import { hideFieldArt, renderFields } from '../src/systems/fieldArt.ts';
import { advanceFields, placeField, resetWeaponFields } from '../src/systems/weaponFields.ts';
import {
  createCustomProjectileMesh,
  hideProjectiles,
  renderProjectiles,
  updateProjectileVisual,
} from '../src/core/projectileVisuals.ts';

afterEach(hideProjectiles);

function shot(id: string, scale = 1, color = WEAPONS[id].color) {
  const def = WEAPONS[id];
  const m = createCustomProjectileMesh(
    id,
    color,
    def.bulletWidth * scale,
    def.bulletLength * scale,
    new Vector3(1, 0, 0),
  );
  assert.ok(m instanceof Mesh);
  return m;
}

function batches(scene: Scene) {
  const group = scene.getObjectByName('arena-projectiles');
  return (
    group?.children.filter((o): o is InstancedMesh => o.visible && o instanceof InstancedMesh) ?? []
  );
}

test('projectile types have distinct geometry, shared materials and finite vertex colours', () => {
  const ids = Object.keys(WEAPONS).filter(
    (id) => id !== 'orbital_kill_ping' && id !== 'saturation_strike',
  );
  const scene = new Scene();
  const shapes = new Set<string>();
  const paints = new Set();
  for (const id of ids) {
    const a = shot(id),
      b = shot(id, 1.93);
    assert.notEqual(a, b);
    assert.equal(a.geometry, b.geometry);
    assert.equal(a.material, b.material);
    paints.add(a.material);
    const pos = a.geometry.getAttribute('position'),
      rgba = a.geometry.getAttribute('color');
    assert.equal(pos.count, rgba.count);
    assert.equal(rgba.itemSize, 4);
    assert.ok(pos.array.every(Number.isFinite), id);
    assert.ok(
      rgba.array.every((v: number) => v >= 0 && v <= 1),
      id,
    );
    assert.ok(!shapes.has(pos.array.join(',')), 'Fallback or identical mesh for ' + id);
    shapes.add(pos.array.join(','));
    scene.add(a, b);
  }
  renderProjectiles(scene, 1 / 60);
  assert.equal(paints.size, 1);
  assert.equal(new Set(batches(scene).map((b) => b.material)).size, 2);
  assert.equal(batches(scene).length, ids.length);
  assert.ok(batches(scene).every((b) => b.count === 2));
});

test('batch growth releases the replaced buffer and keeps every pose, including the leading shot', () => {
  const scene = new Scene();
  const head = shot('omega_pulse');
  head.position.set(3, 0.5, 4);
  scene.add(head);
  renderProjectiles(scene, 1 / 60);
  const first = batches(scene)[0];
  let retired = 0;
  first.addEventListener('dispose', () => retired++);
  const count = first.instanceMatrix.count + 1;
  for (let i = 1; i < count; i++) scene.add(shot('omega_pulse'));
  renderProjectiles(scene, 1 / 60);
  const [batch] = batches(scene);
  assert.equal(retired, 1);
  assert.equal(batch.count, count);
  assert.equal(first.geometry, batch.geometry);
  const m = new Matrix4();
  batch.getMatrixAt(0, m);
  assert.deepEqual(new Vector3().setFromMatrixPosition(m), head.position);
  assert.ok(new Vector3(0, 0, 1).transformDirection(m).distanceTo(new Vector3(1, 0, 0)) < 1e-7);
  for (const o of scene.children.slice()) if (o instanceof Mesh) o.removeFromParent();
  renderProjectiles(scene, 1 / 60);
  assert.equal(scene.children.length, 0);
  scene.add(shot('omega_pulse'));
  renderProjectiles(scene, 1 / 60);
  assert.equal(batches(scene)[0], batch);
  assert.equal(batch.count, 1);
});

test('hostile rounds use separate silhouettes and decorative spin never steers a shot', () => {
  const scene = new Scene();
  const rotor = shot('gale_rotor');
  const velocity = new Vector3(4, 0, 3),
    position = rotor.position.set(0.7, 0.5, 2.4);
  const state = { velocity, position, transform: rotor };
  const yaw = rotor.rotation.y;
  const friendly = shot('smart_rail_needles'),
    enemy = shot('smart_rail_needles', 1, 0xff44aa),
    boss = shot('smart_rail_needles', 1, 0xff3333);
  scene.add(rotor, friendly, enemy, boss);
  for (let i = 0; i < 120; i++) updateProjectileVisual(state, 1 / 60, scene);
  assert.equal(rotor.rotation.y, yaw);
  assert.deepEqual(position.toArray(), [0.7, 0.5, 2.4]);
  assert.deepEqual(velocity.toArray(), [4, 0, 3]);
  renderProjectiles(scene, 1 / 60);
  assert.equal(batches(scene).length, 4);
  assert.notEqual(friendly.geometry, enemy.geometry);
  assert.notEqual(enemy.geometry, boss.geometry);
  friendly.visible = false;
  renderProjectiles(scene, 1 / 60);
  assert.equal(batches(scene).length, 3);
});

test('pulse rims match damage reach after weapons and pilots gain area bonuses', () => {
  for (const id of ['emp_pulse_node', 'blackout_field', 'signal_hijacker']) {
    for (const area of [1, 1.84, 2.6]) {
      const mesh = shot(id, area);
      const p = mesh.geometry.getAttribute('position');
      let reach = 0;
      for (let i = 0; i < p.count; i++) {
        reach = Math.max(reach, Math.hypot(p.getX(i) * mesh.scale.x, p.getZ(i) * mesh.scale.z));
      }
      assert.ok(Math.abs(reach - WEAPONS[id].explodeRadius * area) < 1e-4, id);
    }
  }
});

test('only dense friendly fire tapers near the pilot and the effect clears on reset', (t) => {
  const scene = new Scene();
  const ship = new Group();
  ship.position.set(6, 0.5, -3);
  scene.add(ship);
  const pilot = world.add({
    isLocalPlayer: true,
    isPlayer: true,
    position: ship.position,
    transform: ship,
    velocity: new Vector3(),
  });
  t.after(() => world.remove(pilot));
  const near = shot('omega_pulse');
  near.position.copy(ship.position);
  const far = shot('omega_pulse');
  far.position.set(16, 0.5, -3);
  const protectedArt = [
    shot('smart_rail_needles', 1, 0xff44aa),
    shot('smart_rail_needles', 1, 0xff3333),
    shot('drone_halo'),
    shot('fission_lattice'),
    shot('blackout_field', 1.84),
  ];
  for (const item of protectedArt) item.position.copy(ship.position);
  scene.add(near, far, ...protectedArt);
  const find = (mesh: Mesh) => batches(scene).find((b) => b.geometry === mesh.geometry)!;
  function scale(mesh: Mesh, index = 0) {
    const pose = new Matrix4();
    find(mesh).getMatrixAt(index, pose);
    assert.deepEqual(new Vector3().setFromMatrixPosition(pose), mesh.position);
    return new Vector3().setFromMatrixScale(pose).x;
  }
  renderProjectiles(scene, 1 / 60);
  assert.equal(scale(near), 1);
  const refs = protectedArt.map((item) => scale(item));
  const rounds = Array.from({ length: 96 }, () =>
    world.add({ isProjectile: true, position: new Vector3(), velocity: new Vector3() }),
  );
  t.after(() => rounds.forEach((e) => world.remove(e)));
  for (let i = 0; i < 40; i++) renderProjectiles(scene, 1 / 60);
  assert.ok(scale(near) < 0.2 && scale(far, 1) > 0.7);
  assert.equal(near.scale.x, 1);
  assert.deepEqual(
    protectedArt.map((item) => scale(item)),
    refs,
  );
  const opacity = (mesh: Mesh) => {
    const material = find(mesh).material;
    assert.ok(material instanceof MeshBasicMaterial);
    return material.opacity;
  };
  assert.ok(opacity(near) < 1);
  assert.ok(protectedArt.every((item) => opacity(item) === 1));
  hideProjectiles();
  rounds.splice(0).forEach((e) => world.remove(e));
  renderProjectiles(scene, 1 / 60);
  assert.equal(scale(near), 1);
  assert.equal(opacity(near), 1);
  const { reduceFlashes, reduceMotion } = getSettings();
  t.after(() => setSetting('reduceFlashes', reduceFlashes));
  setSetting('reduceFlashes', true);
  renderProjectiles(scene, 1 / 60);
  assert.ok(opacity(near) < 0.6);
  assert.ok(protectedArt.every((item) => opacity(item) === 1));
  assert.equal(getSettings().reduceMotion, reduceMotion);
});

test('reduced motion keeps stacked strike sights still and preserves the outer damage radius', (t) => {
  const scene = new Scene();
  const reduced = getSettings().reduceMotion;
  t.after(() => {
    hideFieldArt();
    resetWeaponFields();
    setSetting('reduceMotion', reduced);
  });
  setSetting('reduceMotion', true);
  for (let i = 0; i < 12; i++)
    placeField(i % 2 ? 'orbital_kill_ping' : 'saturation_strike', 6, -3, 8.5, 5, 'pilot', 0.5);
  function layer(name: string) {
    const l = scene.getObjectByName(name);
    assert.ok(l instanceof InstancedMesh);
    assert.equal(l.material.blending, NormalBlending);
    assert.ok(l.renderOrder < 5);
    return l;
  }
  renderFields(scene);
  const ranges = layer('field-range');
  const marks = layer('field-lock');
  assert.equal(ranges.count, 12);
  assert.equal(marks.count, 48);
  const poses = marks.instanceMatrix.array.slice();
  advanceFields(0.36);
  renderFields(scene);
  assert.deepEqual(marks.instanceMatrix.array, poses);
  assert.equal(ranges.instanceMatrix.getX(0), 8.5);
  advanceFields(0.17);
  renderFields(scene);
  assert.equal(marks.count, 0);
  assert.equal(layer('field-beam').count, 12);
  assert.ok(layer('field-fill').instanceMatrix.getX(0) < 2);
});

test('instant pulses deduplicate and expire, and dive and run teardown clear their traces', () => {
  const scene = new Scene();
  function cast() {
    const m = shot('emp_pulse_node');
    scene.add(m);
    m.removeFromParent();
  }
  cast();
  cast();
  cast();
  renderProjectiles(scene, 0.05);
  assert.equal(batches(scene)[0]?.count, 1);
  for (let i = 0; i < 6; i++) renderProjectiles(scene, 0.05);
  assert.equal(scene.children.length, 0);
  cast();
  renderProjectiles(scene, 0.01, false);
  renderProjectiles(scene, 0.01);
  assert.equal(scene.children.length, 0);
  cast();
  hideProjectiles();
  renderProjectiles(scene, 0.01);
  assert.equal(scene.children.length, 0);
});
