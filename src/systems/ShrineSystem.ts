/** Relay structures and timed combat buffs. BreachSystem owns access and rewards. */
import * as THREE from 'three';
import { world } from '../core/world';
import { uiState, announce } from '../core/UIState.svelte';
import { playLevelUp } from '../core/audio';
import { haptics } from '../core/haptics';

export type ShrineKind = 'fire' | 'armor' | 'speed';

export interface ShrineSpot {
  x: number;
  z: number;
  kind: ShrineKind;
  name: string;
  color: number;
}

// THE PIT: relay pylons form a loose triangle around the center deck,
// clear of the z=0 maglev lane and the corner vaults.
export const SHRINE_SPOTS: ShrineSpot[] = [
  { x: 22, z: -30, kind: 'fire', name: 'PULSE RELAY', color: 0x00e5ff },
  { x: -32, z: 26, kind: 'armor', name: 'AEGIS RELAY', color: 0xffaa00 },
  { x: 30, z: 32, kind: 'speed', name: 'VELOCITY RELAY', color: 0xff3d77 },
];

interface ShrineState {
  spot: ShrineSpot;
  group: THREE.Group;
  crystal: THREE.Mesh;
}

let shrines: ShrineState[] = [];
let initialized = false;
function buildShrine(scene: THREE.Scene, spot: ShrineSpot): ShrineState {
  const group = new THREE.Group();
  group.position.set(spot.x, 0, spot.z);

  const baseMat = new THREE.MeshStandardMaterial({
    color: 0x1a2230,
    roughness: 0.4,
    metalness: 0.8,
  });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.0, 0.6, 8), baseMat);
  base.position.y = 0.3;
  group.add(base);

  const pillarMat = new THREE.MeshStandardMaterial({
    color: 0x232c3c,
    roughness: 0.35,
    metalness: 0.85,
  });
  const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.5, 2.6, 6), pillarMat);
  pillar.position.y = 1.9;
  group.add(pillar);

  const crystalMat = new THREE.MeshStandardMaterial({
    color: spot.color,
    emissive: spot.color,
    emissiveIntensity: 1.6,
  });
  const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.7), crystalMat);
  crystal.position.y = 3.8;
  group.add(crystal);

  scene.add(group);
  return { spot, group, crystal };
}

/** Relay crystal glow tracks the door's ready state (driven by BreachSystem). */
export function setShrineReadyByKind(kind: ShrineKind, ready: boolean): void {
  for (const s of shrines) {
    if (s.spot.kind !== kind) continue;
    (s.crystal.material as THREE.MeshStandardMaterial).emissiveIntensity = ready ? 1.6 : 0.15;
  }
}

/** RELAY TOWER breach reward: the district buff (BreachSystem calls this). */
export function grantShrineBuff(kind: ShrineKind, duration: number): void {
  playLevelUp();
  haptics.select();
  switch (kind) {
    case 'fire':
      uiState.shrineFireTimer = duration;
      announce('PULSE RELAY — WEAPONS OVERDRIVEN');
      break;
    case 'armor':
      uiState.shrineArmorTimer = duration;
      announce('AEGIS RELAY — DAMAGE HALVED');
      break;
    case 'speed':
      uiState.shrineSpeedTimer = duration;
      announce('VELOCITY RELAY — SPEED SURGE');
      break;
  }
}

/** Map-exclusive passive. Returns false if the player already owns it. */
export function grantScavengerChip(player: {
  passiveSlots?: { passiveId: string; level: number }[];
}): boolean {
  const slots = player.passiveSlots ?? (player.passiveSlots = []);
  if (slots.some((slot) => slot.passiveId === 'scavenger_chip')) return false;
  slots.push({ passiveId: 'scavenger_chip', level: 1 });
  uiState.passiveSlots = [...slots];
  return true;
}

/** Full reset for a no-reload restart. */
export function resetShrineSystem(): void {
  for (const s of shrines) {
    (s.crystal.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.6;
  }
  uiState.shrineFireTimer = 0;
  uiState.shrineArmorTimer = 0;
  uiState.shrineSpeedTimer = 0;
}

/** The owner displays the buff. The host simulates all weapon and armor buffs. */
export function ShrineSystem(dt: number, scene: THREE.Scene) {
  if (!initialized) {
    initialized = true;
    shrines = SHRINE_SPOTS.map((spot) => buildShrine(scene, spot));
  }
  if (uiState.shrineFireTimer > 0)
    uiState.shrineFireTimer = Math.max(0, uiState.shrineFireTimer - dt);
  if (uiState.shrineArmorTimer > 0)
    uiState.shrineArmorTimer = Math.max(0, uiState.shrineArmorTimer - dt);
  if (uiState.shrineSpeedTimer > 0)
    uiState.shrineSpeedTimer = Math.max(0, uiState.shrineSpeedTimer - dt);
  if (uiState.isMultiplayer) {
    for (const p of world.with('isPlayer')) {
      if (p.isLocalPlayer) continue;
      if (p.fireTimer) p.fireTimer = Math.max(0, p.fireTimer - dt);
      if (p.armorTimer) p.armorTimer = Math.max(0, p.armorTimer - dt);
      if (p.speedTimer) p.speedTimer = Math.max(0, p.speedTimer - dt);
    }
  }
}
