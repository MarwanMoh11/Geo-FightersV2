/** Every board gives pilots a short milestone, a reason to explore the arena
 * and a longer challenge. Keep the original IDs so existing claims survive. */
export interface RunSummary {
  kills: number;
  time: number;
  level: number;
  creditsCollected: number;
  chestsOpenedThisRun: number;
  victory: boolean;
  corruption: number;
  bestCombo: number;
  uplinks: number;
  rootkits: number;
  evolved: number;
}
export interface QuestDef {
  id: string;
  description: string;
  reward: number;
  target: number;
  stat: keyof RunSummary;
  minCorruption?: number;
  clock?: boolean;
}
export interface QuestReward {
  id: string;
  description: string;
  reward: number;
}
const milestones: QuestDef[] = [
  {
    id: 'q_kills_300',
    description: 'Destroy 300 enemies in one run',
    reward: 60,
    target: 300,
    stat: 'kills',
  },
  {
    id: 'q_level_12',
    description: 'Reach level 12 in one run',
    reward: 70,
    target: 12,
    stat: 'level',
  },
  {
    id: 'q_credits_40',
    description: 'Collect 40 credits in one run',
    reward: 60,
    target: 40,
    stat: 'creditsCollected',
  },
  {
    id: 'q_combo_50',
    description: 'Hit a ×50 kill combo',
    reward: 70,
    target: 50,
    stat: 'bestCombo',
  },
  {
    id: 'q_time_4',
    description: 'Survive to 4:00',
    reward: 50,
    target: 240,
    clock: true,
    stat: 'time',
  },
];
const field: QuestDef[] = [
  { id: 'q_uplink', description: 'Secure an uplink', reward: 90, target: 1, stat: 'uplinks' },
  {
    id: 'q_chests_2',
    description: 'Open two chests in one run',
    reward: 100,
    target: 2,
    stat: 'chestsOpenedThisRun',
  },
  {
    id: 'q_rootkit',
    description: 'Earn a rootkit from a dive',
    reward: 120,
    target: 1,
    stat: 'rootkits',
  },
];
const challenges: QuestDef[] = [
  {
    id: 'q_kills_600',
    description: 'Destroy 600 enemies in one run',
    reward: 100,
    target: 600,
    stat: 'kills',
  },
  {
    id: 'q_time_7',
    description: 'Survive to 7:00',
    reward: 90,
    target: 420,
    clock: true,
    stat: 'time',
  },
  {
    id: 'q_corrupt_2',
    description: 'Survive to 3:00 at Corruption 2+',
    reward: 90,
    target: 180,
    clock: true,
    stat: 'time',
    minCorruption: 2,
  },
  { id: 'q_win', description: 'Win a run', reward: 150, target: 1, stat: 'victory' },
  { id: 'q_evolve', description: 'Evolve a weapon', reward: 120, target: 1, stat: 'evolved' },
  {
    id: 'q_uplinks_3',
    description: 'Secure three uplinks in one run',
    reward: 150,
    target: 3,
    stat: 'uplinks',
  },
];

export const QUEST_POOL = [...milestones, ...field, ...challenges];

export function drawQuests(random: () => number) {
  const picks: QuestDef[] = [];
  for (const group of [milestones, field, challenges]) {
    const available = group.filter((q) => !picks.some((p) => p.stat === q.stat));
    picks.push(available[Math.floor(random() * available.length)]);
  }
  return picks.map((q) => q.id);
}
export function questProgress(def: QuestDef, run: RunSummary) {
  const current = Math.min(
    def.target,
    Math.max(0, Math.floor(run.corruption < (def.minCorruption ?? 0) ? 0 : Number(run[def.stat]))),
  );
  return {
    current,
    percent: Math.floor((100 * current) / def.target),
    complete: current === def.target,
  };
}
export function earnedQuests(
  ids: readonly string[],
  claimed: readonly string[],
  run: RunSummary,
): QuestReward[] {
  return QUEST_POOL.filter(
    (def) => ids.includes(def.id) && !claimed.includes(def.id) && questProgress(def, run).complete,
  ).map(({ id, description, reward }) => ({ id, description, reward }));
}
