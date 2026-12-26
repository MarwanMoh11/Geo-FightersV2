/** Hosts send a world, guests send only their own controls. A turn or stop can
 * go out on the next render without doubling the steady snapshot rate. */
export class NetworkCadence {
  private elapsed = 0;
  private lastX = 0;
  private lastY = 0;
  private earlyHost = false;

  tick(dt: number, host: boolean, bytes: number, x: number, y: number) {
    const heavy = host && bytes > 20_000;
    const interval = heavy ? 1 / 20 : 1 / 30;
    this.elapsed += dt;
    // Don't wait another display frame for a fraction of a millisecond
    // when rounded timestamps put the update just short of its deadline.
    const due = this.elapsed + 0.0005 >= interval;
    if (!due) {
      // Leave bandwidth for the horde. Each early host snapshot also needs
      // one regular tick before the next, even under constant stick input.
      if (heavy || (host && this.earlyHost) || this.elapsed < 1 / 65) return false;
      if (Math.abs(x - this.lastX) <= 0.2 && Math.abs(y - this.lastY) <= 0.2) return false;
    }
    this.earlyHost = host && !due;
    this.lastX = x;
    this.lastY = y;
    // Preserve fractions at non-integral display rates. Never replay an old
    // tick after a stall or send an extra catch-up packet after an early one.
    this.elapsed = due ? Math.max(0, this.elapsed - interval) % interval : 0;
    return true;
  }
}
