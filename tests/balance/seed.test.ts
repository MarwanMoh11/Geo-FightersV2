import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { installOfflineModules, isolateCosmetics, randomStream } from './headless.ts';

async function setup(t: TestContext) {
  const original = Math.random;
  Math.random = randomStream(32);
  const offline = installOfflineModules();
  const graphics = isolateCosmetics();
  Object.assign(globalThis, { $state: <T>(v: T) => v });
  t.after(() => {
    Math.random = original;
    graphics.deregister();
    offline.deregister();
    Reflect.deleteProperty(globalThis, '$state');
  });
  const { offerProtocolChoice, selectProtocol } =
    await import('../../src/core/ProtocolRegistry.ts');
  const { uiState } = await import('../../src/core/UIState.svelte.ts');
  return { uiState, offerProtocolChoice, selectProtocol };
}

test('adding meshes and impact particles cannot reroll the next protocol offer', async (t) => {
  const { uiState, offerProtocolChoice } = await setup(t);
  const { Scene, Mesh, Vector3 } = await import('three');
  const { world } = await import('../../src/core/world.ts');
  const { spawnImpactFX } = await import('../../src/systems/combatEffects.ts');

  Math.random = randomStream(3);
  offerProtocolChoice();
  const first = [...uiState.protocolChoices];
  assert.equal(first.length, 3);
  const next = Math.random();
  assert.notEqual(next, randomStream(3)());

  Math.random = randomStream(3);
  const scene = new Scene();
  scene.add(new Mesh());
  spawnImpactFX(new Vector3(), scene, 'emp_pulse_node');
  assert.ok(world.count('isParticle') > 0);
  offerProtocolChoice();
  assert.deepEqual(uiState.protocolChoices, first);
  assert.equal(Math.random(), next);
});

test('only the first ordinary solo draft recommends recovery and keeps two distinct alternatives', async (t) => {
  const { uiState, offerProtocolChoice, selectProtocol } = await setup(t);
  const draft = (seed: number, tutorial: boolean, party = false, daily = false) => {
    Object.assign(uiState, { showOnboarding: tutorial, isMultiplayer: party, isDailyRun: daily });
    Math.random = randomStream(seed);
    offerProtocolChoice();
    return {
      cards: [...uiState.protocolChoices],
      tip: uiState.showProtocolTip,
      next: Math.random(),
    };
  };
  const positions = new Set<number>();
  for (let seed = 1; seed <= 64; seed++) {
    const normal = draft(seed, false);
    positions.add(normal.cards.indexOf('vampiric_cache'));
    assert.ok(!normal.tip);
    assert.deepEqual(draft(seed, true, true), normal);
    assert.deepEqual(draft(seed, true, false, true), normal);
    const first = draft(seed, true);
    assert.ok(first.tip);
    assert.equal(first.cards[0], 'vampiric_cache');
    assert.equal(new Set(first.cards).size, 3);
    assert.ok(first.cards.slice(1).every((id) => normal.cards.includes(id)));
    assert.equal(first.next, normal.next);
    selectProtocol(first.cards[1]);
    assert.ok(!uiState.showProtocolTip);
  }
  assert.deepEqual(positions, new Set([-1, 0, 1, 2]));
});
