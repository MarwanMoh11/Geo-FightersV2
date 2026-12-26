import { uiState, announce } from '../core/UIState.svelte';
import { playCollect } from '../core/audio';
import type { Entity } from '../core/world';

const MILESTONES = [25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];

/** The host maintains each pilot's streak. A guest may receive several kills
 * at once, including a milestone skipped by an unordered snapshot. */
export function showCombo(p: Entity, silent = false) {
  const old = uiState.combo;
  const current = p.combo ?? 0;
  uiState.combo = current;
  uiState.bestCombo = p.bestCombo ?? 0;
  if (silent || old >= current) return;
  for (let i = MILESTONES.length - 1; i >= 0; i--) {
    const mark = MILESTONES[i];
    if (old < mark && mark <= current) {
      announce('COMBO ×' + mark);
      playCollect(1 + Math.min(i, 5) * 0.15);
      return;
    }
  }
}
