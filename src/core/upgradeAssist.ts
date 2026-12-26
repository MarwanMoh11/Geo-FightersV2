import type { Entity } from './world';
import type { UpgradeOption } from '../systems/UpgradeSystem';
import { WEAPONS } from './WeaponRegistry';

export type UpgradeAssist = 'manual' | 'owned' | 'all';
type Build = Pick<Entity, 'weaponSlots' | 'passiveSlots' | 'health'>;

/** Rank only the cards rolled for this level. The original order breaks ties.
 * Owned mode never spends a free slot, a skip, a reroll or a banish. */
export function assistedChoice(mode: UpgradeAssist, options: UpgradeOption[], player: Build) {
  if (mode === 'manual') return;
  let best: UpgradeOption | undefined;
  let top = 0;
  for (const option of options) {
    const { id, type, currentLevel = 0 } = option;
    let score = 0;
    if (type === 'weapon_level') {
      const partner = WEAPONS[id]?.evolutionRequires;
      const paired = partner && player.passiveSlots?.some((p) => p.passiveId === partner);
      score = (paired ? 85 : 70) + currentLevel;
    } else if (type === 'passive_level') {
      score = 45 + currentLevel;
    } else if (mode === 'all') {
      if (type === 'health') {
        const hp = player.health;
        score = hp && hp.current <= hp.max * 0.25 ? 110 : 1;
      } else if (type === 'passive_new') {
        const pairs = player.weaponSlots?.some(
          (w) => WEAPONS[w.weaponId]?.evolutionRequires === id,
        );
        score = pairs ? 100 : 30;
      } else if (type === 'weapon_new') {
        const partner = WEAPONS[id]?.evolutionRequires;
        const pairs = partner && player.passiveSlots?.some((p) => p.passiveId === partner);
        score = pairs ? 80 : 60;
      }
    }
    if (score > top) {
      best = option;
      top = score;
    }
  }
  return best;
}
