/** Keep keyboard navigation on actual buttons. Native activation of Skip,
 * Reroll or Banish must never also accept the first card. */
export function choiceKeys(event: KeyboardEvent, grid?: HTMLElement) {
  if (
    !grid ||
    event.defaultPrevented ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.isComposing
  )
    return;
  const dialog = grid.closest('[role="dialog"]');
  const active = document.activeElement;
  if (!dialog || (active !== document.body && !dialog.contains(active))) return;

  const cards = Array.from(grid.querySelectorAll<HTMLButtonElement>('[data-choice]:enabled'));
  if (!cards.length) return;

  if (event.key === 'Enter' || event.key === ' ') {
    if (event.repeat) event.preventDefault();
    else if (event.target === dialog || event.target === document.body) {
      event.preventDefault();
      cards[0].click();
    }
    return;
  }
  if (/^[1-9]$/.test(event.key)) {
    const card = cards[Number(event.key) - 1];
    if (card) {
      event.preventDefault();
      if (!event.repeat) card.click();
    }
    return;
  }
  const step = ['ArrowRight', 'ArrowDown'].includes(event.key)
    ? 1
    : ['ArrowLeft', 'ArrowUp'].includes(event.key)
      ? -1
      : 0;
  if (!step) return;
  event.preventDefault();
  const current = cards.findIndex((button) => button === document.activeElement);
  const start = current < 0 && step === -1 ? 0 : current;
  cards[(start + step + cards.length) % cards.length].focus();
}
