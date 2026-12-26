/** Only the browser's standard layout guarantees a consistent button order. */
export const PadButton = {
  confirm: 1 << 0,
  back: 1 << 1,
  jack: 1 << 2,
  ping: 1 << 3,
  left: 1 << 4,
  right: 1 << 5,
  start: 1 << 9,
} as const;
export type PadDirection = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';
export interface PadSample {
  x: number;
  y: number;
  pressed: number;
  direction?: PadDirection;
}
const DEAD_ZONE = 0.2;

/** Digital movement takes priority over the stick. The radial dead zone
 * preserves the full speed range, including a normalized diagonal. */
export function samplePad(pad: Pick<Gamepad, 'axes' | 'buttons'>, output: PadSample) {
  let mask = 0;
  for (let i = 0; i < Math.min(16, pad.buttons.length); i++)
    if (pad.buttons[i]?.pressed) mask |= 1 << i;
  const dx = ((mask >> 15) & 1) - ((mask >> 14) & 1);
  const dy = ((mask >> 13) & 1) - ((mask >> 12) & 1);
  const digital = !!(dx || dy);
  const x = digital ? dx : (pad.axes[0] ?? 0),
    y = digital ? dy : (pad.axes[1] ?? 0);
  const length = Math.hypot(x, y);
  const factor =
    Number.isFinite(length) && length > DEAD_ZONE
      ? Math.min(1, (length - DEAD_ZONE) / (1 - DEAD_ZONE)) / length
      : 0;
  output.x = factor ? x * factor : 0;
  output.y = factor ? y * factor : 0;
  output.pressed = mask & 0xfff;
  output.direction =
    !factor || length < 0.55
      ? undefined
      : Math.abs(x) > Math.abs(y)
        ? x < 0
          ? 'ArrowLeft'
          : 'ArrowRight'
        : y < 0
          ? 'ArrowUp'
          : 'ArrowDown';
}

/** Button edges are never repeated. Center a held stick after an overlay
 * opens so a pilot dodging right doesn't scroll past the first upgrade. */
export class PadEdges {
  private buttons = 0;
  private prior: PadDirection | undefined;
  private repeatAt = 0;
  private activeMenu = false;
  private waitForCenter = false;
  action = 0;
  arrow: PadDirection | undefined;

  reset(held = 0) {
    this.buttons = held;
    this.prior = this.arrow = undefined;
    this.action = this.repeatAt = 0;
    this.activeMenu = false;
    this.waitForCenter = false;
  }
  update(sample: PadSample, menu: boolean, now: number) {
    this.action = sample.pressed & ~this.buttons;
    this.buttons = sample.pressed;
    const d = sample.direction;
    this.arrow = undefined;
    if (menu && !this.activeMenu && this.prior) this.waitForCenter = true;
    this.activeMenu = menu;
    if (!d) this.waitForCenter = false;
    if (menu && d && !this.waitForCenter && (d !== this.prior || now >= this.repeatAt)) {
      this.arrow = d;
      this.repeatAt = now + (d === this.prior ? 155 : 335);
    }
    this.prior = d;
  }
}
