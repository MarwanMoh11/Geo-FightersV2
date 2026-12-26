import assert from 'node:assert/strict';
import test from 'node:test';
import {
  drawQuests,
  earnedQuests,
  questProgress,
  QUEST_POOL,
  type RunSummary,
} from '../src/core/quests.ts';

const sample: RunSummary = {
  kills: 413,
  time: 243.5,
  level: 14,
  creditsCollected: 132,
  chestsOpenedThisRun: 1,
  victory: false,
  corruption: 1,
  bestCombo: 95,
  uplinks: 1,
  rootkits: 1,
  evolved: 0,
};
test('every quest board has three distinct activities and one arena objective', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 5; i++)
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 6; k++) {
        const rolls = [(i + 0.5) / 5, (j + 0.5) / 3, (k + 0.5) / 6];
        const ids = drawQuests(() => rolls.shift()!);
        const stats = new Set(ids.map((id) => QUEST_POOL.find((q) => q.id === id)?.stat));
        assert.equal(stats.size, 3);
        assert.ok(['q_uplink', 'q_chests_2', 'q_rootkit'].includes(ids[1]));
        ids.forEach((id) => seen.add(id));
      }
  assert.equal(seen.size, QUEST_POOL.length);
});
test('progress and payouts use the same run goals and exclude claimed rewards', () => {
  const all = QUEST_POOL.map((q) => q.id);
  const paid = earnedQuests(all, ['q_kills_300', 'q_rootkit'], sample)
    .map((q) => q.id)
    .sort();
  assert.deepEqual(
    paid,
    ['q_credits_40', 'q_level_12', 'q_combo_50', 'q_time_4', 'q_uplink'].sort(),
  );
  const chests = QUEST_POOL.find((q) => q.id === 'q_chests_2')!;
  assert.deepEqual(questProgress(chests, sample), { current: 1, percent: 50, complete: false });
  const more = { ...sample, chestsOpenedThisRun: 4, uplinks: 3, corruption: 2, evolved: 1 };
  assert.deepEqual(questProgress(chests, more), { current: 2, percent: 100, complete: true });
  const final = ['q_chests_2', 'q_corrupt_2', 'q_evolve', 'q_uplinks_3'];
  assert.deepEqual(
    earnedQuests(final, [], more)
      .map((q) => q.id)
      .sort(),
    final.sort(),
  );
  assert.equal(earnedQuests(final, final, more).length, 0);
});
