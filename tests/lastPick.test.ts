import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { Vector3 } from 'three';
import { world, type Entity } from '../src/core/world.ts';
import { installOfflineModules } from './balance/headless.ts';

Object.assign(globalThis, { $state: <T>(v: T) => v });
const hooks = installOfflineModules();
const { uiState } = await import('../src/core/UIState.svelte.ts');
const { getLoadout, recoverLevelPicks, applyLoadout } = await import('../src/core/loadout.ts');
const { makeInput, resetInputBuild, capturePlayers, applyPlayers } =
  await import('../src/core/net/players.ts');
hooks.deregister();
Reflect.deleteProperty(globalThis, '$state');

afterEach(() => {
  resetInputBuild();
  for (const e of [...world.with('position')]) world.remove(e);
});

function starter(local = false): Entity {
  return world.add({
    position: new Vector3(),
    velocity: new Vector3(),
    isPlayer: true,
    ...(local ? { isLocalPlayer: true } : {}),
    connectionId: 'pilot',
    character: 'cypher',
    health: { current: 36, max: 100 },
    level: 2,
    spentUpgrades: 0,
    protocolId: 'momentum_engine',
    shopRanks: { might: 1 },
    weaponSlots: [{ weaponId: 'pulse_repeater', level: 1 }],
    passiveSlots: [],
  });
}

test('a level 33 pilot recovers Lash 7 once without changing their other eleven slots', () => {
  const p = starter();
  p.level = 33;
  p.spentUpgrades = 31;
  p.bonusUpgrades = 3;
  p.lastChest = 2;
  p.weaponSlots = [
    { weaponId: 'pulse_repeater', level: 4 },
    { weaponId: 'monowire_lash', level: 6 },
    { weaponId: 'smart_rail_needles', level: 4 },
    { weaponId: 'emp_pulse_node', level: 2 },
    { weaponId: 'orbital_kill_ping', level: 8 },
    { weaponId: 'overclock_engine', level: 1 },
  ];
  p.passiveSlots = [
    'accelerator_chip',
    'ai_core',
    'capacitor',
    'power_cell',
    'shield_matrix',
    'targeting_os',
  ].map((passiveId, i) => ({ passiveId, level: i === 0 ? 5 : 1 }));
  const ticket = structuredClone(getLoadout(p));
  ticket.weapons[1].level++;
  ticket.spent = 32;
  const recovered = recoverLevelPicks(p, ticket);
  assert.ok(recovered);
  assert.equal(p.weaponSlots[1].level, 6);
  applyLoadout(p, recovered);
  assert.deepEqual(p.weaponSlots, ticket.weapons);
  assert.deepEqual(p.passiveSlots, ticket.passives);
  assert.equal(p.health?.current, 36);
  assert.equal(recoverLevelPicks(p, ticket), null);
});

test('a ticket cannot replace a choice, borrow rewards, spend beyond the level or replay healing', () => {
  const p = starter();
  p.level = 3;
  p.spentUpgrades = 1;
  p.weaponSlots!.push({ weaponId: 'monowire_lash', level: 1 });
  p.bonusUpgrades = 20;
  p.rootkitBudget = 2;
  p.pendingChest = { n: 1, rarity: 'common', credits: 0 };
  p.scavengerEarned = true;
  const ticket = structuredClone(getLoadout(p));
  ticket.weapons[1].level = 2;
  ticket.spent = 2;
  assert.ok(recoverLevelPicks(p, ticket));
  for (const change of [
    { spent: 1 },
    { spent: 3 },
    { heals: 1 },
    { chest: 1 },
    { protocol: 'glass_kernel' },
    { ranks: { might: 2 } },
    { exploits: ['ricochet_chip'] },
    { weapons: ticket.weapons.toReversed() },
    { weapons: [{ weaponId: 'pulse_repeater', level: 3 }] },
    { weapons: [ticket.weapons[0], { weaponId: 'smart_rail_needles', level: 2 }] },
    { weapons: [ticket.weapons[0], { weaponId: 'monowire_lash', level: 3 }] },
    { weapons: p.weaponSlots, passives: [{ passiveId: 'scavenger_chip', level: 1 }] },
    { weapons: p.weaponSlots, passives: [{ passiveId: 'made_up', level: 1 }] },
  ])
    assert.equal(recoverLevelPicks(p, { ...ticket, ...change }), null, JSON.stringify(change));
  assert.equal(recoverLevelPicks(p, null), null);
  assert.equal(p.spentUpgrades, 1);
  assert.equal(p.weaponSlots![1].level, 1);
});

test('a recovered new weapon keeps the old clock and only spends confirmed levels', () => {
  const p = starter(true);
  Object.assign(uiState, {
    isMultiplayer: true,
    peerId: 'pilot',
    selectedCharacter: 'cypher',
    activeProtocolId: p.protocolId,
    permanentUpgrades: { might: 1 },
  });
  const [checkpoint] = capturePlayers(true);
  checkpoint.clocks = [375, 250, 100];
  const ticket = structuredClone(getLoadout(p));
  ticket.spent = 1;
  ticket.weapons.push({ weaponId: 'monowire_lash', level: 1 });
  applyPlayers([checkpoint], true, false, ticket);
  const guns = [...world.with('isWeapon', 'weapon')];
  assert.equal(guns.length, 2);
  const old = guns.find((g) => g.weaponId === 'pulse_repeater')!.weapon!;
  assert.deepEqual([old.cooldownTimer, old.critClock, old.pierceClock], [0.375, 0.25, 0.1]);
  assert.equal(guns.find((g) => g.weaponId === 'monowire_lash')!.weapon!.cooldownTimer, 0.1);
  assert.equal(uiState.weaponSlots.length, 2);
  assert.equal(p.spentUpgrades, 1);
  assert.equal(p.level, 2);
  assert.equal(p.health?.current, 36);
});

test('new picks repeat for packet loss without turning partial snapshots into checkpoints', () => {
  const p = starter();
  capturePlayers(true);
  for (let i = 0; i < 4; i++) capturePlayers(false);
  assert.ok(makeInput(p, 1, 1000).build);
  assert.equal(makeInput(p, 2, 1210).build, undefined);
  p.spentUpgrades = 1;
  p.passiveSlots!.push({ passiveId: 'power_cell', level: 1 });
  for (let i = 0; i < 3; i++) {
    const [frame] = capturePlayers(false);
    assert.equal(frame.build, undefined);
    assert.deepEqual(frame.equipment, getLoadout(p));
    assert.deepEqual(makeInput(p, i + 3, 1220 + i * 70).build, getLoadout(p));
  }
  assert.equal(capturePlayers(false)[0].equipment, undefined);
  assert.equal(makeInput(p, 6, 1450).build, undefined);
  assert.ok(makeInput(p, 7, 2250).build);
  const [full] = capturePlayers(true);
  assert.deepEqual(full.build, getLoadout(p));
  assert.equal(full.equipment, undefined);
});
