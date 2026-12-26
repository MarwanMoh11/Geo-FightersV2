import type { Site } from './eventSites';

export const STRIKE_RADIUS = 5.4;
export const STRIKE_DELAY = 3;
export const STRIKE_FADE = 0.62;

export interface Strike extends Site {
  owner?: string;
}

/** Resolve overlapping circles once per victim and credit the closest mark.
 * Both the warning and impact use this inclusive, horizontal boundary. */
export function markAt(marks: readonly Strike[], position: Site): Strike | undefined {
  let best = STRIKE_RADIUS * STRIKE_RADIUS;
  let match: Strike | undefined;
  for (const mark of marks) {
    const d = (mark.x - position.x) ** 2 + (mark.z - position.z) ** 2;
    if (d <= best && (!match || d < best)) {
      match = mark;
      best = d;
    }
  }
  return match;
}

export function addMark(marks: Strike[], position: Site, owner?: string) {
  if (marks.length >= 4 || markAt(marks, position)) return;
  marks.push({ x: position.x, z: position.z, owner });
}

export function validMarks(marks: Strike[] | undefined): marks is Strike[] {
  return (
    Array.isArray(marks) &&
    marks.length > 0 &&
    marks.length <= 4 &&
    marks.every(
      (m) =>
        !!m &&
        Number.isFinite(m.x) &&
        Math.abs(m.x) <= 71 &&
        Number.isFinite(m.z) &&
        Math.abs(m.z) <= 71 &&
        (m.owner === undefined || (typeof m.owner === 'string' && m.owner.length < 100)),
    )
  );
}
