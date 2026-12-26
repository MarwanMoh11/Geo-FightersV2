import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Box3, Color, Group, InstancedMesh, Mesh, Raycaster, Scene, Vector3 } from 'three';
import type { Entity } from '../src/core/world.ts';
import { renderVault } from '../src/systems/vaultArt.ts';

function vault(): Entity {
  return {
    isVault: true,
    isEnemy: true,
    position: new Vector3(0, 0.5, 0),
    velocity: new Vector3(),
    health: { current: 320, max: 320 },
  };
}

test('the data vault reuses one three-draw model across scene changes and mirror replacements', (t) => {
  const scene = new Scene();
  const next = new Scene();
  t.after(() => renderVault(next, undefined));
  renderVault(scene, undefined);
  assert.equal(scene.children.length, 0);
  const target = vault();
  target.position.set(-3, 0.5, 12);
  renderVault(scene, target);
  const root = scene.getObjectByName('data-vault');
  assert.ok(root instanceof Group);
  assert.deepEqual(root.position.toArray(), [-3, 0, 12]);
  assert.equal(target.transform, undefined);
  assert.ok(root.children.length <= 3);
  const resources = root.children.map((child) => {
    assert.ok(child instanceof Mesh && !Array.isArray(child.material));
    assert.equal(child.children.length, 0);
    return { geometry: child.geometry, material: child.material };
  });
  renderVault(scene, target);
  assert.equal(scene.children.length, 1);
  const mirror = vault();
  mirror.rotationY = Math.PI;
  mirror.hitFlashTimer = 1;
  renderVault(next, mirror);
  assert.equal(scene.children.length, 0);
  assert.equal(next.children[0], root);
  assert.deepEqual(root.position.toArray(), [0, 0, 0]);
  assert.equal(root.rotation.y, 0);
  assert.equal(mirror.transform, undefined);
  renderVault(next, undefined);
  assert.equal(root.visible, false);
  assert.equal(root.parent, null);
  renderVault(scene, target);
  assert.equal(scene.children[0], root);
  assert.ok(root.visible);
  root.children.forEach((child, i) => {
    assert.ok(child instanceof Mesh);
    assert.equal(child.geometry, resources[i].geometry);
    assert.equal(child.material, resources[i].material);
  });
});

test('the overhead lock and keyhole are high contrast and the case fits within the ring', (t) => {
  const scene = new Scene();
  t.after(() => renderVault(scene, undefined));
  renderVault(scene, vault());
  scene.updateMatrixWorld();
  const body = scene.getObjectByName('vault-body');
  assert.ok(body instanceof Mesh);
  const size = new Box3().setFromObject(body).getSize(new Vector3());
  assert.ok(size.x >= 2.3 && size.x <= 2.7);
  const positions = body.geometry.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    assert.ok(Math.hypot(positions.getX(i), positions.getZ(i)) < 1.51);
  }
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0));
  const colors = body.geometry.getAttribute('color');
  function luminance(x: number, z: number) {
    ray.ray.origin.set(x, 2, z);
    const hit = ray.intersectObject(body)[0];
    assert.ok(hit?.face);
    const i = hit.face.a;
    return 0.2126 * colors.getX(i) + 0.7152 * colors.getY(i) + 0.0722 * colors.getZ(i);
  }
  assert.ok(luminance(0.01, -0.66) > 0.7); // shackle
  assert.ok(luminance(0.01, -0.32) < 0.05); // opening
  assert.ok(luminance(0.31, 0.23) > 0.5); // gold lock
  assert.ok(luminance(0.01, 0.23) < 0.05); // keyhole
});

test('the vault ring depletes in stable segments without rebuilding or flashing on hit', (t) => {
  const scene = new Scene();
  t.after(() => renderVault(scene, undefined));
  const target = vault();
  renderVault(scene, target);
  const ring = scene.getObjectByName('vault-health');
  assert.ok(ring instanceof InstancedMesh && ring.instanceColor);
  const colors = ring.instanceColor;
  const positions = ring.geometry.getAttribute('position').array.slice();
  const matrixVersion = ring.instanceMatrix.version;
  const color = new Color();
  function check(hp: number, lit: number) {
    target.health!.current = hp;
    renderVault(scene, target);
    for (let i = 0; i < ring.count; i++) {
      ring.getColorAt(i, color);
      assert.equal(color.r > 0.5, i < lit);
    }
  }
  assert.equal(ring.count, 16);
  check(321, 16);
  check(160, 8);
  const version = colors.version;
  target.hitFlashTimer = 0.1;
  check(151, 8);
  assert.equal(colors.version, version);
  check(1, 1);
  check(0, 0);
  check(-40, 0);
  check(320, 16);
  assert.equal(ring.instanceColor, colors);
  assert.equal(ring.instanceMatrix.version, matrixVersion);
  assert.deepEqual(ring.geometry.getAttribute('position').array, positions);
});
