import { MAX_MODE } from './debug';
import * as THREE from 'three';
import { world } from './world';
import { createWeapon } from './loadout';
import { WEAPONS } from './WeaponRegistry';

/**
 * Activate ?max stress-test mode. Called once when the run starts.
 * - Gives the player every weapon at maximum level.
 * - Makes the player invincible (damage immunity).
 * - Forces the horde spawner to saturate at MAX_ENEMIES.
 */
export function applyMaxMode(scene: THREE.Scene): void {
  if (!MAX_MODE) return;

  const player = world.with('isLocalPlayer', 'health').first;
  if (!player) return;

  // Make the player functionally invincible (health never depletes).
  if (player.health) {
    player.health.max = 9999999;
    player.health.current = 9999999;
  }
  // Prevent contact damage from ever ticking the player down.
  player.invulnTimer = 9999;

  // Remove the starter weapon so we can add all weapons cleanly.
  const oldWeapons = Array.from(world.with('isWeapon', 'ownerId'));
  for (const w of oldWeapons) {
    if (w.ownerId === player.id) {
      world.remove(w);
    }
  }
  // Also clear orbitals.
  const oldOrbitals = Array.from(world.with('isOrbital', 'orbitalData'));
  for (const orb of oldOrbitals) {
    if (orb.orbitalData?.ownerId === player.id) {
      if (orb.transform) scene.remove(orb.transform);
      world.remove(orb);
    }
  }

  // Grant every weapon in the registry at its maximum level.
  const allWeaponIds = Object.keys(WEAPONS);
  const slots: { weaponId: string; level: number }[] = [];
  for (const weaponId of allWeaponIds) {
    const def = WEAPONS[weaponId];
    const maxLvl = def.maxLevel;
    slots.push({ weaponId, level: maxLvl });
    createWeapon(player, weaponId, maxLvl);
  }
  player.weaponSlots = slots;
}
