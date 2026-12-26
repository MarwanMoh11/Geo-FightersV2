/** A roving tab stop. Activation follows focus and uses the same click
 * handler as a pointer so state and accessible names cannot drift. */
export function tabKeys(event: KeyboardEvent & { currentTarget: HTMLButtonElement }) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const list = event.currentTarget.parentElement;
  if (!list) return;
  const tabs = Array.from(list.querySelectorAll<HTMLButtonElement>('[role="tab"]:enabled'));
  const index = tabs.indexOf(event.currentTarget);
  if (index < 0) return;
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? tabs.length - 1
        : event.key === 'ArrowRight'
          ? (index + 1) % tabs.length
          : event.key === 'ArrowLeft'
            ? (index + tabs.length - 1) % tabs.length
            : -1;
  if (next < 0) return;
  event.preventDefault();
  tabs[next].focus();
  tabs[next].click();
}
