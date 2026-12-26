import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import type { Entity } from '../src/core/world.ts';
import { creditWallet } from '../src/core/wallet.ts';

function pilot(chip = false): Entity {
  return {
    isPlayer: true,
    position: new Vector3(),
    velocity: new Vector3(),
    health: { current: 50, max: 100 },
    scavengerEarned: chip,
  };
}

test('fractional greed and chip bonuses survive many small awards, including a host handoff', () => {
  const one = pilot(),
    many = pilot();
  for (let i = 0; i < 100; i++) creditWallet(many, 2, 0, { greed: 1 }, i);
  creditWallet(one, 200, 0, { greed: 1 }, 0);
  assert.equal(one.runCredits, 216);
  assert.equal(many.runCredits, one.runCredits);
  assert.equal(one.health?.current, 50);
  const player = pilot(true);
  assert.equal(creditWallet(player, 2, 0, {}, 0), 2);
  const restored = structuredClone(player);
  assert.equal(creditWallet(restored, 2, 0, {}, 0.1), 3);
  assert.equal(restored.runCredits, 5);
  assert.equal(creditWallet(restored, 16, 4, {}, 0.2), 40);
  assert.equal(creditWallet(restored, 0, 0, {}, 2), 0);
  assert.equal(creditWallet(restored, Infinity, 0, {}, 3), 0);
});

test('the chip heals at most once per second, respects max HP and never revives a downed pilot', () => {
  const player = pilot(true);
  const hp = player.health!;
  for (let i = 0; i < 40; i++) creditWallet(player, 1, 0, {}, i / 40);
  assert.equal(hp.current, 51);
  creditWallet(player, 1, 0, {}, 1);
  assert.equal(hp.current, 52);
  hp.current = 99.5;
  creditWallet(player, 1, 0, {}, 2);
  assert.equal(hp.current, 100);
  hp.current = 0;
  creditWallet(player, 1, 0, {}, 4);
  assert.equal(hp.current, 0);
});
