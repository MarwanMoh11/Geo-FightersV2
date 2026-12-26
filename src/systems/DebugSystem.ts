import type * as THREE from 'three';
import { DEBUG } from '../core/debug';
import { EnemyType } from '../core/enemyTypes';
import { spawnEnemy } from '../core/factories';
import { onStateChange } from '../core/GameState';
import { uiState } from '../core/UIState.svelte';
import { WEAPONS } from '../core/WeaponRegistry';
import { world } from '../core/world';
import { debugGrantWeapon } from './UpgradeSystem';

let bound = false;
let panel: HTMLElement | null = null;

// The debug console operates on the current solo run. Opening it must not
// replace the level, remove enemies or create a second set of colliders.
export function DebugSystem(scene: THREE.Scene): void {
  if (!DEBUG || bound) return;
  bound = true;

  window.addEventListener('keydown', (event) => {
    if (event.code !== 'KeyD' || !event.shiftKey || !event.altKey || event.repeat) return;
    if (uiState.gameState !== 'PLAYING' || uiState.isMultiplayer || uiState.dive) return;
    event.preventDefault();
    if (panel) {
      panel.remove();
      panel = null;
    } else {
      panel = createDebugUI(scene);
      document.body.appendChild(panel);
    }
  });

  onStateChange((state) => {
    if (state === 'PLAYING') return;
    panel?.remove();
    panel = null;
  });
}

function createDebugUI(scene: THREE.Scene): HTMLElement {
  const root = document.createElement('aside');
  root.id = 'debug-panel';
  root.setAttribute('aria-label', 'Debug console');
  const title = document.createElement('h2');
  title.textContent = 'DEBUG CONSOLE';
  root.appendChild(title);

  const heal = createButton('FULL HEAL', () => {
    const player = world.with('isLocalPlayer', 'health').first;
    if (player?.health) player.health.current = player.health.max;
  });

  const godMode = createButton('TOGGLE GOD MODE', () => {
    const player = world.with('isLocalPlayer').first;
    if (!player) return;
    player.isInvulnerable = !player.isInvulnerable;
    updateGodMode();
  });
  function updateGodMode() {
    const active = !!world.with('isLocalPlayer').first?.isInvulnerable;
    godMode.setAttribute('aria-pressed', String(active));
    godMode.textContent = active ? 'GOD MODE ON' : 'GOD MODE OFF';
  }
  updateGodMode();
  root.append(heal, godMode);

  const enemies = document.createElement('select');
  enemies.setAttribute('aria-label', 'Enemy type');
  const types = Object.values(EnemyType);
  for (const type of types) enemies.add(new Option(type, type));
  const spawn = createButton('SPAWN ENEMY', () => {
    const player = world.with('isLocalPlayer', 'position').first;
    const type = types[enemies.selectedIndex];
    if (!player || !type) return;
    const angle = Math.random() * Math.PI * 2;
    spawnEnemy(
      scene,
      player.position.x + Math.cos(angle) * 15,
      player.position.z + Math.sin(angle) * 15,
      type,
    );
  });
  root.append(enemies, spawn);

  const weapons = document.createElement('select');
  weapons.setAttribute('aria-label', 'Weapon');
  for (const weapon of Object.values(WEAPONS)) weapons.add(new Option(weapon.name, weapon.id));
  root.append(
    weapons,
    createButton('ADD WEAPON', () => debugGrantWeapon(weapons.value)),
  );
  return root;
}

function createButton(text: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.textContent = text;
  button.onclick = onClick;
  button.className = 'debug-btn';
  return button;
}
