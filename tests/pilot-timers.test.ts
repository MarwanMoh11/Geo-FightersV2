import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import {
  advancePilotTimers,
  extendChain,
  breakChain,
  MENU_SHIELD,
} from '../src/systems/pilotTimers';
import type { Entity } from '../src/core/world';

function fighter(): Entity {
  return {
    isPlayer: true,
    health: { current: 100, max: 100 },
    position: new Vector3(),
    velocity: new Vector3(),
  };
}

test('closing and reopening a co-op menu cannot renew a depleted shield', () => {
  const p = fighter();
  advancePilotTimers(p, MENU_SHIELD - 1, true);
  assert.equal(p.menuShield, 1);
  advancePilotTimers(p, 2, true);
  assert.equal(p.menuShield, 0);
  advancePilotTimers(p, 0.1, false);
  advancePilotTimers(p, 0.1, true);
  assert.equal(p.menuShield, 0);
  advancePilotTimers(p, 10, false);
  assert.equal(p.menuShield, 5);
  advancePilotTimers(p, 40, false);
  assert.equal(p.menuShield, MENU_SHIELD);
});
test('a streak survives menu time in solo, expires in simulation time and breaks on damage', () => {
  const p = fighter();
  extendChain(p);
  advancePilotTimers(p, 0, false);
  extendChain(p);
  advancePilotTimers(p, 1.9, true);
  extendChain(p);
  assert.equal(p.combo, 3);
  advancePilotTimers(p, 2.1, false);
  assert.equal(p.combo, 0);
  extendChain(p);
  breakChain(p);
  assert.equal(p.combo, 0);
  assert.equal(p.bestCombo, 3);
  p.health.current = 0;
  extendChain(p);
  assert.equal(p.combo, 0);
});
