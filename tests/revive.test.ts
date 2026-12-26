import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { installOfflineModules } from './balance/headless.ts';
import { world } from '../src/core/world.ts';

Object.assign(globalThis, { $state: <T>(value: T) => value });
installOfflineModules();
const { uiState } = await import('../src/core/UIState.svelte.ts');
const { selectProtocol } = await import('../src/core/ProtocolRegistry.ts');
const { getDefaultStats } = await import('../src/core/PlayerStats.ts');
const { CoopSystem } = await import('../src/systems/CoopSystem.ts');
const { PassiveEffectsSystem } = await import('../src/systems/PassiveEffectsSystem.ts');
const { applyPlayers, capturePlayers, remotePlayers, updateAuthority } =
  await import('../src/core/net/players.ts');

function party(protocol: string) {
  Object.assign(uiState, {
    gameState: 'PLAYING',
    isHost: true,
    isMultiplayer: true,
    permanentUpgrades: {},
  });
  const pilot = world.add({
    position: new Vector3(),
    velocity: new Vector3(),
    isPlayer: true,
    isLocalPlayer: true,
    health: { current: 100, max: 100 },
    stats: getDefaultStats(),
  });
  const friend = world.add({
    position: new Vector3(1, 0, 0),
    velocity: new Vector3(),
    isPlayer: true,
    health: { current: 20, max: 100 },
  });
  selectProtocol(protocol);
  pilot.health!.current = 0;
  pilot.downedBy = 'shot';
  return { pilot, friend };
}
afterEach(() => {
  remotePlayers.clear();
  for (const p of [...world.with('isPlayer')]) world.remove(p);
});

test('a promoted teammate completes the remaining third of a revive without a second down', () => {
  const { pilot, friend } = party('mirror_process');
  pilot.connectionId = uiState.peerId = 'rescuer';
  friend.connectionId = 'wing';
  remotePlayers.set('wing', friend);
  pilot.health!.current = 100;
  friend.health!.current = 0;
  CoopSystem(2);
  const rows = capturePlayers(false);
  const progress = rows.find((r) => r.c === 'wing')!.r;
  assert.equal(progress, 0.67);
  // Only the host saw the first down. Its replacement must pick up from
  // the last network frame without restarting the three-second rescue.
  uiState.isHost = false;
  friend.downAnnounced = undefined;
  friend.reviveProgress = undefined;
  applyPlayers(rows);
  uiState.isHost = true;
  updateAuthority(true);
  CoopSystem(0.5);
  assert.ok(friend.reviveProgress! > 0.83);
  assert.equal(friend.health?.current, 0);
  CoopSystem(0.5);
  assert.equal(friend.health?.current, 50);
  assert.equal(friend.downAnnounced, false);
  assert.equal(friend.reviveProgress, 0);
});

for (const [id, max, recovery] of [
  ['mirror_process', 100, 0],
  ['glass_kernel', 50, 0],
  ['vampiric_cache', 80, 2],
] as const) {
  test(id + ' revives at half of its own maximum before regeneration resumes', () => {
    const { pilot } = party(id);
    const h = pilot.health!;
    assert.equal(h.max, max);
    for (let i = 0; i < 179; i++) {
      PassiveEffectsSystem(1 / 60);
      CoopSystem(1 / 60);
      assert.equal(h.current, 0);
    }
    assert.equal(pilot.downedBy, 'shot');
    for (let i = 0; i < 2 && !h.current; i++) CoopSystem(1 / 60);
    assert.equal(h.current, Math.round(max / 2));
    assert.equal(pilot.reviveProgress, 0);
    assert.equal(pilot.downedBy, undefined);
    assert.equal(pilot.invulnTimer, 2);
    PassiveEffectsSystem(1);
    assert.equal(h.current, max / 2 + recovery);
  });
}

test('a disconnected, diving or distant teammate cannot channel a revive', () => {
  const { pilot, friend } = party('vampiric_cache');
  // A living pilot outside the revive radius keeps the run going.
  world.add({
    position: new Vector3(10, 0, 0),
    velocity: new Vector3(),
    isPlayer: true,
    health: { current: 5, max: 100 },
  });
  CoopSystem(1.5);
  assert.equal(pilot.reviveProgress, 0.5);
  friend.isDiving = true;
  CoopSystem(0.5);
  assert.equal(pilot.reviveProgress, 0.25);
  friend.isDiving = undefined;
  friend.away = true;
  CoopSystem(3);
  assert.equal(pilot.reviveProgress, 0);
  friend.away = undefined;
  uiState.isHost = false;
  CoopSystem(3);
  assert.equal(pilot.health?.current, 0);
  uiState.isHost = true;
  CoopSystem(3);
  assert.equal(pilot.health?.current, 40);
});
