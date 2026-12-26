/**
 * Browser storage can throw on access (sandboxed frames), on reads, or only
 * on writes (quota). Keep failed writes for this page so e.g. checking the
 * daily quests twice cannot pay them out twice in private browsing.
 */
const pending = new Map<string, string>();

export function readLocal(key: string): string | null {
  const value = pending.get(key);
  if (value !== undefined) return value;
  try {
    return typeof window === 'undefined' ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeLocal(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    const storage = window.localStorage;
    // A frame can expose setItem while denying reads. Don't overwrite a
    // profile we cannot load, and keep this page's writes readable.
    if (storage.getItem(key) !== value) {
      storage.setItem(key, value);
      if (storage.getItem(key) !== value) {
        pending.set(key, value);
        return;
      }
    }
    pending.delete(key);
  } catch {
    pending.set(key, value);
  }
}

/** A readable profile is not necessarily writable (e.g. a full quota). */
export function storageAvailable(): boolean {
  if (typeof window === 'undefined' || pending.size) return false;
  try {
    const storage = window.localStorage;
    const key = '__geofighters_probe__';
    const previous = storage.getItem(key);
    storage.setItem(key, previous ?? '1');
    const available = storage.getItem(key) === (previous ?? '1');
    if (previous === null) storage.removeItem(key);
    return available;
  } catch {
    return false;
  }
}

/** Include session-only progress when checkpointing to a portal. */
export function localKeys(): string[] {
  const keys = new Set(pending.keys());
  try {
    const storage = window.localStorage;
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key !== null) keys.add(key);
    }
  } catch {
    // In an embed, the in-memory copy may be our only profile.
  }
  return [...keys];
}

export function readJson(key: string): unknown {
  const raw = readLocal(key);
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readRecord(key: string): Record<string, unknown> {
  const value = readJson(key);
  return isRecord(value) ? value : {};
}

/** Reject non-numeric and unsafe values before clamping to the game's range. */
export function savedNumber(
  value: unknown,
  fallback = 0,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    Math.abs(value) > Number.MAX_SAFE_INTEGER
  )
    return fallback;
  return Math.min(max, Math.max(min, value));
}

export function savedIds(value: unknown, allowed: readonly string[]): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(value.filter((id): id is string => typeof id === 'string' && allowed.includes(id))),
  ];
}
