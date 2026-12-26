import type { Entity } from '../core/world';

export const MENU_SHIELD = 15;
const CHAIN_SECONDS = 2;

/** Host simulation time, including during co-op menus. Reopening a modal
 * cannot refill the reserve. A solo pause runs no simulation ticks. */
export function advancePilotTimers(p: Entity, dt: number, menu: boolean) {
  if (menu) {
    p.menuShield = Math.max(0, (p.menuShield ?? MENU_SHIELD) - dt);
  } else if (p.menuShield !== undefined && p.menuShield < MENU_SHIELD) {
    p.menuShield = Math.min(MENU_SHIELD, p.menuShield + dt * 0.5);
  }
  if (p.combo) {
    p.chainRemaining = Math.max(0, (p.chainRemaining ?? 0) - dt);
    if (!p.chainRemaining) p.combo = 0;
  }
}

export function extendChain(p: Entity) {
  if (p.away || (p.health?.current ?? 0) <= 0) return;
  p.combo = (p.combo ?? 0) + 1;
  p.bestCombo = Math.max(p.bestCombo ?? 0, p.combo);
  p.chainRemaining = CHAIN_SECONDS;
}

export function breakChain(p: Entity) {
  p.combo = p.chainRemaining = 0;
}
