import { PadButton, PadEdges, samplePad, type PadSample } from '../core/gamepad';
import { setGameState } from '../core/GameState';
import { uiState, showToast } from '../core/UIState.svelte';
import { confirmPad, cyclePadFocus, navigatePad, pressPadKey } from '../ui/controls/padNavigation';
import { controlsEnabled, padMotion, triggerOverload } from './InputSystem';
import { startBreach, useSkeletonKey } from './BreachSystem';
import { pingSquad } from './SquadPing';

const sample: PadSample = { x: 0, y: 0, pressed: 0 };
const edges = new PadEdges();
let index = -1;
let checkAt = 0;
let suspended = false;

function active(value: boolean) {
  if (uiState.usingGamepad === value) return;
  uiState.usingGamepad = value;
  document.documentElement.toggleAttribute('data-gamepad', value);
}
function clear(disconnected = false) {
  index = -1;
  padMotion.x = padMotion.y = 0;
  edges.reset();
  if (disconnected && uiState.usingGamepad) {
    if (!uiState.isMultiplayer && controlsEnabled() && !uiState.dive) setGameState('PAUSED');
    showToast('Controller disconnected · Use keyboard or touch');
  }
  active(false);
}

export function initGamepad() {
  if (!navigator.getGamepads) return;
  window.addEventListener('gamepadconnected', () => {
    checkAt = 0;
  });
  window.addEventListener('gamepaddisconnected', (e) => {
    if (e.gamepad.index === index) clear(true);
  });
  window.addEventListener('blur', () => {
    suspended = true;
    clear();
  });
  window.addEventListener('focus', () => {
    suspended = false;
    checkAt = 0;
  });
  document.addEventListener('visibilitychange', () => {
    clear();
    checkAt = 0;
  });
  function otherInput(event: Event) {
    if (event.isTrusted) active(false);
  }
  window.addEventListener('pointerdown', otherInput, true);
  window.addEventListener('keydown', otherInput, true);
}

function connectedPad(now: number) {
  if (suspended || !navigator.getGamepads || now < checkAt) return;
  try {
    const pads = navigator.getGamepads();
    const same = pads[index];
    if (same?.connected && same.mapping === 'standard') return same;
    if (index !== -1) clear(true);
    for (const pad of pads) if (pad?.connected && pad.mapping === 'standard') return pad;
    // No pad attached. A connection event wakes polling immediately.
    checkAt = now + 800;
  } catch {
    // Embedded sites may disable gamepad access via Permissions Policy.
    clear();
    checkAt = now + 5000;
  }
}

export function GamepadSystem(now: number) {
  padMotion.x = padMotion.y = 0;
  const pad = connectedPad(now);
  if (!pad) return;
  samplePad(pad, sample);
  if (index !== pad.index) {
    index = pad.index;
    // Ignore a held wake-up button, including after switching back to the tab.
    edges.reset(sample.pressed);
    if (sample.pressed) active(true);
  }
  const playing = controlsEnabled();
  edges.update(sample, !playing, now);
  const press = edges.action;
  if (press || edges.arrow || (playing && (sample.x || sample.y))) active(true);
  if (uiState.networkRecovery) return;
  if (press & PadButton.back || (press & PadButton.start && !uiState.dive && !uiState.breach)) {
    pressPadKey('Escape');
    return;
  }
  if (playing) {
    padMotion.x = sample.x;
    padMotion.y = sample.y;
    if (uiState.dive) return;
    if (press & PadButton.confirm) triggerOverload();
    else if (press & PadButton.ping && uiState.isMultiplayer) pingSquad();
    else if (uiState.breachPrompt) {
      if (press & PadButton.jack) startBreach(false);
      else if (press & PadButton.right) startBreach(true);
      else if (press & PadButton.left) useSkeletonKey();
    }
    return;
  }
  if (press & PadButton.confirm) confirmPad();
  else if (press & PadButton.left) cyclePadFocus(-1);
  else if (press & PadButton.right) cyclePadFocus(1);
  else if (edges.arrow) navigatePad(edges.arrow);
}
