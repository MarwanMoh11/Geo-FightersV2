import type { Entity } from './world';
import { corruptionCredits } from './corruption';
import { greedMultiplier } from './ShopRegistry';

/** Carry fractions between payouts. Two-credit drops would otherwise make a
 * +8% purchase indistinguishable from +50% when rounded up per kill. */
export function creditWallet(
  p: Entity,
  value: number,
  corruption: number,
  ranks: Record<string, number>,
  time: number,
) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const chip = !!p.scavengerEarned;
  const gross =
    value * corruptionCredits(corruption) * greedMultiplier(ranks) * (chip ? 1.25 : 1) +
    (p.creditCarry ?? 0);
  const amount = Math.floor(gross + 1e-8);
  p.creditCarry = Math.max(0, gross - amount);
  p.runCredits = (p.runCredits ?? 0) + amount;
  if (
    chip &&
    p.health &&
    p.health.current > 0 &&
    p.health.current < p.health.max &&
    time >= (p.nextChipHeal ?? 0)
  ) {
    p.health.current = Math.min(p.health.max, p.health.current + 1);
    p.nextChipHeal = time + 1;
  }
  return amount;
}
