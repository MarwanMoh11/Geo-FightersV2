import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Box3, Raycaster, Scene, Vector3 } from 'three';
import { detachTransform } from '../src/core/detach.ts';
import { world } from '../src/core/world.ts';
import { anomalyArt } from '../src/systems/anomalyArt.ts';
import { LifecycleSystem } from '../src/systems/LifecycleSystem.ts';
import { ParticleSystem } from '../src/systems/ParticleSystem.ts';

test('each anomaly marks the entire six-unit trigger on the deck with a low fill and bright edges', () => {
  const footprints = [];
  for (const type of ['overclock', 'defrag', 'leak'] as const) {
    const mesh = anomalyArt(type);
    const { geometry, material } = mesh;
    const bounds = new Box3().setFromObject(mesh);
    assert.deepEqual(bounds.min.toArray(), [-3, 0, -3]);
    assert.deepEqual(bounds.max.toArray(), [3, 0, 3]);
    assert.equal(mesh.children.length, 0);
    assert.equal(geometry.groups.length, 0);
    assert.ok(material.transparent && material.vertexColors && !material.wireframe);
    assert.ok(material.depthTest && !material.depthWrite);
    const colors = geometry.getAttribute('color');
    assert.equal(colors.itemSize, 4);
    const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0));
    function alphas(x: number, z: number) {
      ray.ray.origin.set(x, 1, z);
      return ray.intersectObject(mesh).map((hit) => colors.getW(hit.face!.a));
    }
    for (const [x, z] of [
      [0.1, 2.96],
      [0.1, -2.96],
      [2.96, 0.1],
      [-2.96, 0.1],
    ]) {
      assert.ok(
        alphas(x, z).some((a) => a > 0.85),
        type + ' rim visible from above',
      );
    }
    for (const [x, z] of [
      [-1.8, -1.7],
      [1.8, -1.7],
      [1.8, 1.7],
      [-1.8, 1.7],
    ]) {
      assert.ok(
        alphas(x, z).some((a) => a > 0.08 && a <= 0.25),
        type + ' translucent fill',
      );
    }
    assert.ok(
      alphas(0.01, 0.02).some((a) => a > 0.85),
      type + ' central symbol',
    );
    assert.equal(alphas(3.01, 0).length, 0);
    footprints.push(geometry.getAttribute('position').array);
    material.dispose();
  }
  // Distinguish the zones by shape, including when colour is unavailable.
  assert.notDeepEqual(footprints[0], footprints[1]);
  assert.notDeepEqual(footprints[1], footprints[2]);
  assert.notDeepEqual(footprints[2], footprints[0]);
});

test('anomalies retain their bounds until expiry and release only their own material', (t) => {
  const scene = new Scene();
  function spawn(x: number, lifeTimer: number) {
    const mesh = anomalyArt('leak');
    mesh.position.set(x, 0.02, -2);
    scene.add(mesh);
    const entity = world.add({
      isParticle: true,
      isAnomaly: true,
      transform: mesh,
      position: mesh.position.clone(),
      velocity: new Vector3(),
      lifeTimer,
      maxLife: 20,
    });
    t.after(() => {
      if (mesh.parent) {
        detachTransform(entity);
        world.remove(entity);
      }
    });
    return { entity, mesh };
  }
  const first = spawn(0, 19.5);
  const second = spawn(7, 1);
  assert.equal(first.mesh.geometry, second.mesh.geometry);
  assert.notEqual(first.mesh.material, second.mesh.material);
  let released = 0;
  const disposed = () => released++;
  first.mesh.geometry.addEventListener('dispose', disposed);
  t.after(() => first.mesh.geometry.removeEventListener('dispose', disposed));
  first.mesh.material.addEventListener('dispose', disposed);
  second.mesh.material.addEventListener('dispose', disposed);
  ParticleSystem(0.25);
  assert.deepEqual(first.mesh.scale.toArray(), [1, 1, 1]);
  assert.deepEqual(first.entity.position.toArray(), [0, 0.02, -2]);
  assert.equal(first.mesh.material.opacity, 1);
  LifecycleSystem(0.5);
  assert.equal(first.mesh.parent, null);
  assert.equal(second.mesh.parent, scene);
  assert.equal(released, 1);
  detachTransform(second.entity);
  world.remove(second.entity);
  assert.equal(released, 2);
  assert.equal(scene.children.length, 0);
});
