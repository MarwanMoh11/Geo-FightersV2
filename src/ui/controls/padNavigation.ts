import type { PadDirection } from '../../core/gamepad';

function current() {
  return document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
}

/** Use the same card, maze, timer and dialog handlers as the keyboard. A
 * synthetic key does not run the browser's native button action. */
export function pressPadKey(key: PadDirection | 'Enter' | 'Escape') {
  const target = current();
  const init = { key, code: key, bubbles: true, cancelable: true };
  const unhandled = target.dispatchEvent(new KeyboardEvent('keydown', init));
  // Some hacks remove the panel immediately when the final move succeeds.
  (target.isConnected ? target : document.body).dispatchEvent(new KeyboardEvent('keyup', init));
  return unhandled;
}

const actions = 'button:enabled, [href], input:enabled, select:enabled, summary, [tabindex="0"]';
function available(el: HTMLElement) {
  return (
    el.tabIndex >= 0 &&
    !el.closest('[inert],[hidden],[aria-hidden="true"],:disabled') &&
    el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility !== 'hidden'
  );
}

function context() {
  const active = current();
  const dialog =
    active.closest<HTMLElement>('[role="dialog"],[role="alertdialog"]') ??
    Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"],[role="alertdialog"]'))
      .filter((el) => el.getClientRects().length)
      .at(-1);
  const root = dialog ?? document.body;
  return {
    active,
    items: Array.from(root.querySelectorAll<HTMLElement>(actions)).filter(available),
  };
}
function primary(items: HTMLElement[]) {
  return items.find((el) =>
    el.matches(
      '.play-cta, [data-choice], .b-rules-go, .ui-btn.primary, [role=tab][aria-selected=true]',
    ),
  );
}

export function cyclePadFocus(step: number) {
  const { active, items } = context();
  if (!items.length) return;
  const i = items.indexOf(active);
  const next =
    i === -1
      ? (primary(items) ?? items[step > 0 ? 0 : items.length - 1])
      : items[(i + step + items.length) % items.length];
  next.focus();
}

export function navigatePad(arrow: PadDirection) {
  if (!pressPadKey(arrow)) return;
  const delta = arrow === 'ArrowRight' || arrow === 'ArrowDown' ? 1 : -1;
  const active = current();
  if (
    active instanceof HTMLInputElement &&
    active.type === 'range' &&
    (arrow === 'ArrowLeft' || arrow === 'ArrowRight')
  ) {
    if (delta > 0) active.stepUp();
    else active.stepDown();
    active.dispatchEvent(new Event('input', { bubbles: true }));
    active.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  cyclePadFocus(delta);
}

export function confirmPad() {
  if (!pressPadKey('Enter')) return;
  const { active, items } = context();
  if (items.includes(active)) {
    active.click();
    return;
  }
  // Only activate a known default. Other dialogs start on a focused
  // option and wait for confirmation before spending or leaving.
  const intended = primary(items);
  if (intended && !intended.matches('[role=tab]')) intended.click();
  else (intended ?? items[0])?.focus();
}
