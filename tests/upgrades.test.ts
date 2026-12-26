import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getPassiveBonusesAtLevel, PASSIVES, passiveRank } from '../src/core/PassiveRegistry';
import {
  getBaseWeapons,
  getWeaponStatsAtLevel,
  WEAPONS,
  weaponUpgradeText,
} from '../src/core/WeaponRegistry';

test('every weapon card shows the real gain, including fractions, area and pierce', () => {
  let tested = 0;
  for (const weapon of getBaseWeapons()) {
    for (let rank = 1; rank < weapon.maxLevel; rank++) {
      const from = getWeaponStatsAtLevel(weapon.id, rank)!;
      const to = getWeaponStatsAtLevel(weapon.id, rank + 1)!;
      const card = weaponUpgradeText(weapon.id, rank);
      assert.ok(card.length > 0, weapon.id + ' at ' + rank);
      assert.doesNotMatch(card, /NaN|Infinity|[+−]0(?!\.)\b/);
      assert.equal(card.includes('damage'), to.damage > from.damage);
      assert.equal(card.includes('shot'), to.projectiles > from.projectiles);
      assert.equal(card.includes('area'), to.area > from.area);
      assert.equal(card.includes('cooldown'), to.cooldown < from.cooldown);
      assert.equal(card.includes('pierce'), to.pierce > from.pierce);
      tested++;
    }
  }
  assert.ok(tested >= 119);
  assert.match(weaponUpgradeText('cryo_foam_disperser', 1), /\+0\.4 base damage/);
  assert.match(weaponUpgradeText('monowire_lash', 1), /\+1\.5 base damage, .*\+1 pierce/);
});

test('AI Core has a useful bonus on every rank without changing projectile milestones', () => {
  const def = PASSIVES.ai_core;
  const ranks = [
    { amount: 1 },
    { amount: 1, area: 0.05 },
    { amount: 2, area: 0.05 },
    { amount: 2, area: 0.1 },
    { amount: 3, area: 0.1 },
  ];
  for (const [index, expected] of ranks.entries()) {
    const level = index + 1;
    assert.deepEqual(getPassiveBonusesAtLevel(def.id, level), expected);
    assert.equal(passiveRank(def, level).description, level % 2 ? '+1 projectile' : '+5% area');
  }
  assert.deepEqual(getPassiveBonusesAtLevel(def.id, 99), ranks.at(-1));
});

test('every evolution has a real passive and a distinct evolved weapon', () => {
  const evolutions = new Set<string>();
  for (const weapon of getBaseWeapons()) {
    assert.ok(PASSIVES[weapon.evolutionRequires!], weapon.id);
    assert.ok(WEAPONS[weapon.evolvesInto!]?.isEvolved, weapon.id);
    assert.ok(!evolutions.has(weapon.evolvesInto!), weapon.id);
    evolutions.add(weapon.evolvesInto!);
  }
  assert.equal(evolutions.size, 17);
});
