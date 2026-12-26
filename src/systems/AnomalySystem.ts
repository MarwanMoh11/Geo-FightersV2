import { world, type Entity } from '../core/world';
import { uiState, announce } from '../core/UIState.svelte.ts';
import { spawnDamageNumber } from './DamageNumberSystem';
import * as THREE from 'three';
import { handleEnemyDeath } from './CollisionSystem';
import { spawnEnemy } from '../core/factories';
import { EnemyType } from '../core/enemyTypes';
import { drainLeak, LEAK_DPS, livingPlayers, nearestPilot, protectedPlayer } from './CombatPlayers';
import { fieldSite, nearbySite, openSite } from './eventSites';
import type { Poi } from './WayfindingSystem';
import { anomalyArt } from './anomalyArt';

let spawnTimer = 15.0; // spawn first anomaly after 15 seconds, then every 45 seconds
let damageTimer = 0;
const zones: Entity[] = [];
const leaks: Entity[] = [];

// --- DATA VAULT (greed event) ---
// A stationary loot piñata spawns every ~100s; crack it within the window for
// a credit shower + guaranteed chest (payout handled in CollisionSystem).
let vaultTimer = 60.0; // first vault at 1:00
let activeVault: Entity | null = null;
let vaultExpiry = 0;

/** Full reset for a no-reload restart (entities are swept by the run reset). */
export function resetAnomalySystem(): void {
  spawnTimer = 15.0;
  damageTimer = 0;
  zones.length = leaks.length = 0;
  vaultTimer = 60.0;
  activeVault = null;
  vaultExpiry = 0;
  uiState.insideOverclockZone = false;
  uiState.insideDefragZone = false;
  uiState.insideLeakZone = false;
}

function isHostOrSolo(): boolean {
  return !uiState.isMultiplayer || uiState.isHost;
}

/** The simulation and every guest render the same snapshot bounds. */
export function createAnomalyZone(
  scene: THREE.Scene,
  type: 'overclock' | 'defrag' | 'leak',
  ax: number,
  az: number,
) {
  const mesh = anomalyArt(type);
  mesh.position.set(ax, 0.02, az); // flat on ground
  scene.add(mesh);

  return world.add({
    isAnomaly: true,
    isParticle: true, // let LifecycleSystem handle cleanup automatically
    position: new THREE.Vector3(ax, 0.02, az),
    velocity: new THREE.Vector3(0, 0, 0),
    transform: mesh,
    lifeTimer: 0,
    maxLife: 20.0, // persists 20 seconds
    anomalyType: type,
    size: 6.0, // 6x6 bounds
  });
}

export function captureAnomalyTimers() {
  return { spawnTimer, vaultTimer, vaultExpiry };
}

export function restoreAnomalyTimers(timers: ReturnType<typeof captureAnomalyTimers>) {
  spawnTimer = timers.spawnTimer;
  vaultTimer = timers.vaultTimer;
  vaultExpiry = timers.vaultExpiry;
  activeVault = null;
  for (const e of world.with('isEnemy'))
    if (e.isVault) {
      activeVault = e;
      break;
    }
}

export function mirrorVault(vault: Entity | null, remaining: number) {
  activeVault = vault;
  vaultExpiry = remaining;
}

export function vaultPoi(): Poi | null {
  if (!activeVault || vaultExpiry <= 0 || !activeVault.health || activeVault.health.current <= 0)
    return null;
  const { x, z } = activeVault.position;
  return {
    x,
    z,
    label: 'Vault ' + Math.ceil(vaultExpiry) + 's',
    color: '#ffcf62',
    maxDist: 52,
    radius: 1.8,
  };
}

function spawnVault(scene: THREE.Scene, from: THREE.Vector3, gameTime: number): void {
  const angle = Math.random() * Math.PI * 2;
  const dist = 10 + Math.random() * 6;
  let x = from.x + Math.cos(angle) * dist;
  let z = from.z + Math.sin(angle) * dist;
  if (!openSite(x, z, 2)) ({ x, z } = nearbySite(from, 2, angle));
  const vault = spawnEnemy(scene, x, z, EnemyType.FIREWALL);
  if (!vault) return;

  vault.isVault = true;
  vault.moveSpeed = 0;
  const hp = Math.round(180 * (1 + gameTime / 240)); // scale with run time
  vault.health = { current: hp, max: hp };
  vault.xpValue = 50;

  // Active vaults have a separate gold shell and an in-world health ring.
  activeVault = vault;
  vaultExpiry = 18.0;
  announce('DATA VAULT DETECTED');
}

function tickVault(dt: number): void {
  if (!activeVault) return;
  if (!activeVault.health || activeVault.health.current <= 0) {
    activeVault = null;
    vaultExpiry = 0;
    return;
  }
  vaultExpiry -= dt;
  if (vaultExpiry <= 0) {
    world.remove(activeVault);
    activeVault = null;
    vaultExpiry = 0;
    announce('VAULT ESCAPED');
  }
}

function contains(zone: Entity, x: number, z: number) {
  const half = (zone.size ?? 6) / 2;
  return Math.abs(zone.position.x - x) <= half && Math.abs(zone.position.z - z) <= half;
}

export function AnomalySystem(dt: number, scene: THREE.Scene) {
  if (uiState.gameState !== 'PLAYING') return;

  const player = world.with('isLocalPlayer', 'position', 'health').first;
  if (!player || !player.health) return;

  if (isHostOrSolo()) {
    const anchor = player.health.current > 0 ? player : livingPlayers[0];
    vaultTimer -= dt;
    if (vaultTimer <= 0 && !activeVault && anchor) {
      vaultTimer = 100;
      spawnVault(scene, anchor.position, uiState.gameTime);
    }
    tickVault(dt);
    spawnTimer -= dt;
    if (spawnTimer <= 0 && anchor) {
      spawnTimer = 45;
      const type = (['overclock', 'defrag', 'leak'] as const)[Math.floor(Math.random() * 3)];
      const pos = fieldSite(
        anchor.position,
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 16,
        type === 'leak' ? livingPlayers : undefined,
      );
      if (pos) createAnomalyZone(scene, type, pos.x, pos.z);
    }
  }

  zones.length = leaks.length = 0;
  let insideOverclock = false,
    insideDefrag = false,
    insideLeak = false;
  for (const zone of world.with('isAnomaly', 'anomalyType', 'size')) {
    zones.push(zone);
    if (zone.anomalyType === 'leak') leaks.push(zone);
    if (!contains(zone, player.position.x, player.position.z)) continue;
    if (zone.anomalyType === 'overclock') insideOverclock = true;
    if (zone.anomalyType === 'defrag') insideDefrag = true;
    if (zone.anomalyType === 'leak') insideLeak = true;
  }
  uiState.insideOverclockZone = insideOverclock;
  uiState.insideDefragZone = insideDefrag;
  uiState.insideLeakZone = insideLeak;

  // Local HUD feedback for the leak field. The HP change itself is applied by
  // the host (below) — a client editing its own health here would just be
  // overwritten by the next snapshot, which is why joiners used to stand in
  // leak pools taking no damage at all.
  if (insideLeak && !protectedPlayer(player)) {
    damageTimer += dt;
    if (damageTimer + 1e-9 >= 0.5) {
      damageTimer -= 0.5;
      uiState.damageFlash++;
      spawnDamageNumber(player.position, LEAK_DPS / 2, 'player');
    }
  } else damageTimer = 0;

  // Everything past this point mutates authoritative state (player HP, enemy
  // HP, enemy velocity), so it belongs to the host alone.
  if (!isHostOrSolo()) return;

  for (const p of livingPlayers) {
    p.inOverclock = false;
    if (p.away || !p.health || p.health.current <= 0) continue;
    let healing = false;
    let draining = false;
    for (const zone of zones) {
      if (!contains(zone, p.position.x, p.position.z)) continue;
      if (zone.anomalyType === 'overclock') p.inOverclock = true;
      if (zone.anomalyType === 'defrag') healing = true;
      if (zone.anomalyType === 'leak') draining = true;
    }
    if (healing) p.health.current = Math.min(p.health.max, p.health.current + 3 * dt);
    if (draining) drainLeak(p, dt);
  }

  // Defrag changes pursuit in EnemySystem. Only red leaks need a damage pass.
  if (!leaks.length) return;
  for (const enemy of world.with('isEnemy', 'health')) {
    if (enemy.isICE || !enemy.health || enemy.health.current <= 0) continue;
    for (const zone of leaks) {
      if (!contains(zone, enemy.position.x, enemy.position.z)) continue;
      enemy.health.current -= 90 * dt;
      enemy.hitFlashTimer = 0.1;
      if (enemy.health.current <= 0 && !enemy.isBoss) {
        const owner = nearestPilot(enemy.position);
        handleEnemyDeath(enemy, scene, '', 0xff4055, owner?.connectionId);
      }
      break;
    }
  }
}
