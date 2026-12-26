/**
 * CharacterRegistry — playable avatars with distinct starts and quirks.
 *
 * Each character = starting weapon + stat identity + one memorable quirk.
 * Most are locked behind achievements (see ProgressManager) — the roster page
 * is the game's primary unlock carrot.
 */

import type { PlayerStats } from './PlayerStats';
import type { OverloadContext } from './characterMechanics';
import {
  cypherRebootSurgeActivate,
  titanAftershockActivate,
  titanAftershockTick,
  fluxChaosEchoActivate,
} from './characterMechanics';

export interface CharacterMechanic {
  name: string;
  duration: number;
  description: string;
  /** Hook called once per overload-activation step. Returns nothing. */
  onOverloadActivate?: (ctx: OverloadContext) => void;
  /** Hook called per-frame while overload is active. Returns nothing. */
  onOverloadTick?: (ctx: OverloadContext) => void;
}

export interface CharacterDef {
  id: string;
  name: string;
  color: number; // core tint
  weaponName: string;
  starterWeaponId: string;
  baseHp: number;
  /** Multiplies/adjusts the default stat block at run start. */
  applyStats: (s: PlayerStats) => void;
  statPreview: string[]; // short chips like "HP: 100"
  mechanic: CharacterMechanic;
}

export const CHARACTERS: CharacterDef[] = [
  {
    id: 'cypher',
    name: 'CYPHER',
    color: 0x00d5ff,
    weaponName: 'MK-1 Pulse Repeater',
    starterWeaponId: 'pulse_repeater',
    baseHp: 100,
    applyStats: () => {},
    statPreview: ['HP: 100', 'SPD: 100%', 'Might: 100%'],
    mechanic: {
      name: 'System Reboot',
      duration: 7,
      description: 'Stun nearby enemies, reload every weapon and double your fire rate.',
      onOverloadActivate: cypherRebootSurgeActivate,
    },
  },
  {
    id: 'lash',
    name: 'LASH',
    color: 0xff00ff,
    weaponName: 'Monowire Lash',
    starterWeaponId: 'monowire_lash',
    baseHp: 90,
    applyStats: (s) => {
      s.moveSpeed *= 1.15;
      s.luck *= 1.1;
    },
    statPreview: ['HP: 90', 'SPD: 115%', 'Luck: 110%'],
    mechanic: {
      name: 'Static Field',
      duration: 7,
      description: 'Sprint through enemies unharmed. Leave a trail of damaging tears.',
    },
  },
  {
    id: 'rail',
    name: 'RAIL',
    color: 0x00ff88,
    weaponName: 'Smart Rail Needles',
    starterWeaponId: 'smart_rail_needles',
    baseHp: 120,
    applyStats: (s) => {
      s.might *= 1.15;
      s.moveSpeed *= 0.9;
      s.armor += 1;
    },
    statPreview: ['HP: 120', 'SPD: 90%', 'Might: 115%', 'Armor: +1'],
    mechanic: {
      name: 'Siege Mode',
      duration: 7,
      description: 'Lock in place and fire four times as fast. Find a safe spot first.',
    },
  },
  {
    id: 'nova',
    name: 'NOVA',
    color: 0xaa66ff,
    weaponName: 'EMP Pulse Node',
    starterWeaponId: 'emp_pulse_node',
    baseHp: 95,
    applyStats: (s) => {
      s.area *= 1.25;
      s.might *= 0.9;
    },
    statPreview: ['HP: 95', 'Area: 125%', 'Might: 90%'],
    mechanic: {
      name: 'Singularity',
      duration: 7,
      description: 'Pull the swarm into a damaging ring around your fighter.',
    },
  },
  {
    id: 'byte',
    name: 'BYTE',
    color: 0xffcc00,
    weaponName: 'Drone Halo',
    starterWeaponId: 'drone_halo',
    baseHp: 100,
    applyStats: (s) => {
      s.magnet *= 1.5;
      s.luck *= 1.15;
      s.might *= 0.95;
    },
    statPreview: ['HP: 100', 'Magnet: 150%', 'Luck: 115%', 'Might: 95%'],
    mechanic: {
      name: 'Salvage Vortex',
      duration: 7,
      description: 'Draw XP shards from across the arena, even while moving.',
    },
  },
  {
    id: 'ghost',
    name: 'GHOST',
    color: 0xccccff,
    weaponName: 'Memory Leak',
    starterWeaponId: 'memory_leak',
    baseHp: 70,
    applyStats: (s) => {
      s.cooldown += 0.15;
      s.moveSpeed *= 1.1;
    },
    statPreview: ['HP: 70', 'CDR: +15%', 'SPD: 110%'],
    mechanic: {
      name: 'Phase Shift',
      duration: 4,
      description: 'Move 50% faster and slip through enemies and shots unharmed.',
    },
  },
  {
    id: 'titan',
    name: 'TITAN',
    color: 0xff8844,
    weaponName: 'Orbital Kill Ping',
    starterWeaponId: 'orbital_kill_ping',
    baseHp: 150,
    applyStats: (s) => {
      s.armor += 2;
      s.moveSpeed *= 0.8;
      s.might *= 1.1;
    },
    statPreview: ['HP: 150', 'Armor: +2', 'SPD: 80%', 'Might: 110%'],
    mechanic: {
      name: 'Seismic Slam',
      duration: 7,
      description: 'Knock enemies back, gain 5 armor and strike again every half second.',
      onOverloadActivate: titanAftershockActivate,
      onOverloadTick: titanAftershockTick,
    },
  },
  {
    id: 'flux',
    name: 'FLUX',
    color: 0xff3377,
    weaponName: 'Overclock Engine',
    starterWeaponId: 'overclock_engine',
    baseHp: 85,
    applyStats: (s) => {
      s.luck *= 1.25;
      s.curse += 0.25;
      s.might *= 1.05;
    },
    statPreview: ['HP: 85', 'Luck: 125%', 'Curse: +25%', 'Might: 105%'],
    mechanic: {
      name: 'Chaos Surge',
      duration: 7,
      description:
        'Roll a blast, frenzy, heal or credits. A 1 in 3 chance triggers an echo after 3s.',
      onOverloadActivate: fluxChaosEchoActivate,
    },
  },
];

export function getCharacter(id: string): CharacterDef {
  return CHARACTERS.find((c) => c.id === id) ?? CHARACTERS[0];
}
