/** Shared by the HUD, the run report, daily challenges and the board. Whole
 * seconds match the visible clock and do not reward sub-frame rounding. */
export function runScore(time, kills, victory = false) {
  return Math.floor(Math.max(0, time)) * 10 + Math.max(0, kills) + (victory ? 2000 : 0);
}
