/** Built out of releases. The QA bundle uses the production optimizer and
 * an explicit mode, so public URL parameters cannot grant equipment. */
declare const __GEO_TOOLS__: boolean;
export const diagnostics = typeof __GEO_TOOLS__ !== 'undefined' && __GEO_TOOLS__;
export function debugFlag(key: string) {
  return (
    diagnostics &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).has(key)
  );
}
export const DEBUG = diagnostics && debugFlag('debug');
export const TEST_MODE = diagnostics && debugFlag('test');
export const MAX_MODE = diagnostics && debugFlag('max');

/** Log only when debug mode is active. */
export function dlog(...args: unknown[]) {
  if (DEBUG) console.log(...args);
}

/** Warn only when debug mode is active. */
export function dwarn(...args: unknown[]) {
  if (DEBUG) console.warn(...args);
}
