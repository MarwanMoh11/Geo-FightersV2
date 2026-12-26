import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assistedChoice } from '../src/core/upgradeAssist';
import type { UpgradeOption } from '../src/systems/UpgradeSystem';

const build = {
  weaponSlots: [{ weaponId: 'pulse_repeater', level: 6 }],
  passiveSlots: [{ passiveId: 'regen_module', level: 3 }],
  health: { current: 70, max: 100 },
};
const card = (type: UpgradeOption['type'], id: string, currentLevel = 0): UpgradeOption => ({
  type,
  id,
  name: id,
  description: '',
  weight: 1,
  currentLevel,
});
const upgrade = card('weapon_level', 'pulse_repeater', 6);
const match = card('passive_new', 'power_cell');
const passive = card('passive_level', 'regen_module', 3);
const weapon = card('weapon_new', 'monowire_lash');
const heal = card('health', 'health_boost');
test('assist defaults to manual and owned mode cannot consume a new slot', () => {
  assert.equal(assistedChoice('manual', [upgrade, match], build), undefined);
  assert.equal(assistedChoice('owned', [weapon, heal, match], build), undefined);
  assert.equal(assistedChoice('owned', [match, passive], build), passive);
  assert.equal(assistedChoice('owned', [passive, upgrade, match], build), upgrade);
});
test('full assist picks only rolled cards, prioritizes evolution pairs and saves a low-health pilot', () => {
  assert.equal(assistedChoice('all', [heal, match, upgrade], build), match);
  assert.equal(assistedChoice('all', [weapon, upgrade], build), upgrade);
  assert.equal(
    assistedChoice('all', [match, upgrade, heal], { ...build, health: { max: 100, current: 12 } }),
    heal,
  );
  assert.equal(assistedChoice('all', [weapon, heal], build), weapon);
  assert.equal(assistedChoice('all', [], build), undefined);
});
