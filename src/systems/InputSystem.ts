import { pingSquad } from './SquadPing';
import { steerRescue } from './rescueDrift';
import { world } from '../core/world';
import { uiState } from '../core/UIState.svelte';
import { playOverloadTrigger } from '../core/audio';
import { emitParty, inCurrentRun } from '../core/net/party';
import { activateOverload } from './CombatPlayers';

export function controlsEnabled() {
  return (
    uiState.gameState === 'PLAYING' &&
    !uiState.showSettings &&
    !uiState.showHowTo &&
    !uiState.showGrimoire &&
    !uiState.showRecords &&
    !uiState.showUpgrade &&
    !uiState.showChestCeremony &&
    !uiState.showProtocolChoice &&
    !uiState.showSecondChance &&
    !uiState.showVictoryChoice &&
    !uiState.showOnboarding &&
    !uiState.exploitTutorial &&
    !uiState.networkRecovery &&
    !uiState.breach
  );
}

export function triggerOverload() {
  if (!controlsEnabled() || uiState.dive || uiState.overloadCharge < 100 || uiState.overloadActive)
    return;
  const p = world.with('isLocalPlayer').first;
  if (!p || !p.health || p.health.current <= 0) return;
  if (uiState.isMultiplayer && !uiState.isHost) {
    const now = performance.now();
    if (!inCurrentRun() || (p.ultimateRequestUntil ?? 0) > now) return;
    // The next input packet can arrive directly over RTC before the reliable
    // command reaches the host. Reset on acknowledgement or allow a retry.
    p.ultimateRequestUntil = now + 450;
    emitParty('client-request', { reqType: 'overload', data: {} });
  } else if (!activateOverload(p)) return;
  playOverloadTrigger();
}

// The touch stick and the controller own separate axes. Releasing either
// source cannot erase the other, including during a private breach dive.
export const padMotion = { x: 0, y: 0 };
export const inputState = { x: 0, y: 0, isShooting: false };
const held = new Set<string>();
const movement = new Set([
  'KeyW',
  'KeyS',
  'KeyA',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);
export function resetVirtualJoystick() {
  inputState.x = inputState.y = 0;
  inputState.isShooting = false;
}
export function resetInput() {
  held.clear();
  uiState.rescueTarget = null;
  padMotion.x = padMotion.y = 0;
  resetVirtualJoystick();
  const p = world.with('isLocalPlayer').first;
  if (p?.input) {
    p.input.x = p.input.y = 0;
    p.input.isShooting = false;
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || !controlsEnabled()) return;
    if (
      e.target instanceof HTMLElement &&
      e.target.closest('input,select,textarea,[contenteditable=true]')
    )
      return;
    if (movement.has(e.code)) {
      e.preventDefault();
      held.add(e.code);
    } else if (e.code === 'KeyG' && !uiState.dive && uiState.isMultiplayer) {
      e.preventDefault();
      if (!e.repeat) pingSquad();
    } else if (e.code === 'Space' && !uiState.dive) {
      if (e.target instanceof HTMLElement && e.target.closest('button,a,[role=button]')) return;
      e.preventDefault();
      if (!e.repeat) triggerOverload();
      held.add(e.code);
    }
  });
  window.addEventListener('keyup', (e) => held.delete(e.code));
  window.addEventListener('blur', resetInput);
  document.addEventListener('visibilitychange', resetInput);
}

const STICK_DEADZONE = 0.12;
export function updateVirtualJoystick(x: number, y: number, isShooting = false) {
  const mag = Math.hypot(x, y);
  if (mag <= STICK_DEADZONE || !Number.isFinite(mag)) resetVirtualJoystick();
  else {
    const scale = Math.min(1, (mag - STICK_DEADZONE) / (1 - STICK_DEADZONE)) / mag;
    inputState.x = x * scale;
    inputState.y = y * scale;
  }
  inputState.isShooting = isShooting;
}

function down(key: string, arrow: string) {
  return Number(held.has(key) || held.has(arrow));
}
export function InputSystem() {
  const p = world.with('input', 'isLocalPlayer').first;
  if (!p?.input) return;
  const isDown = (p.health?.current ?? 1) <= 0;
  if (!controlsEnabled() || (isDown && !uiState.isMultiplayer)) {
    resetInput();
    return;
  }
  if (inputState.x || inputState.y) {
    p.input.x = inputState.x;
    p.input.y = inputState.y;
  } else {
    const dx = down('KeyD', 'ArrowRight') - down('KeyA', 'ArrowLeft');
    const dy = down('KeyS', 'ArrowDown') - down('KeyW', 'ArrowUp');
    const norm = dx && dy ? Math.SQRT1_2 : 1;
    p.input.x = dx || dy ? dx * norm : padMotion.x;
    p.input.y = dx || dy ? dy * norm : padMotion.y;
  }
  if (uiState.rescueTarget !== null) {
    // Assistance uses the normal input path, drift speed and wall checks.
    // Read hardware first so the slightest intentional movement takes over.
    if (!isDown || p.away || p.input.x || p.input.y) uiState.rescueTarget = null;
    else uiState.rescueTarget = steerRescue(p, uiState.rescueTarget) || null;
  }
  p.input.isShooting = !isDown && (held.has('Space') || inputState.isShooting);
}
