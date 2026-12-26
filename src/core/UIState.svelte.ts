import type { RunRecord } from './runHistory';
import type { Launch } from './net/launch';
import type { QuestReward } from './quests';
import type { ArenaId } from './LevelData';
import type { Poi } from '../systems/WayfindingSystem';
import { xpToAdvance } from './XPManager';
import type { Entity, WeaponSlot, PassiveSlot } from './world';
import type { ExploitDef } from './ExploitRegistry';
import type { UpgradeOption } from '../systems/UpgradeSystem';
import { CHARACTER_IDS } from '../../shared/protocol.js';
import { CORRUPTION_DEFAULT, CORRUPTION_MAX } from './corruption';
import { getShopDefaults, purgeSlots, SHOP_TRACKS } from './ShopRegistry';
import { getBaseWeapons } from './WeaponRegistry';
import { PASSIVES } from './PassiveRegistry';
import { readJson, readLocal, readRecord, savedIds, savedNumber, writeLocal } from './storage';

export function saveLocal(key: string, value: string): void {
  writeLocal(key, value);
}

function getUpgradeDefaults(): Record<string, number> {
  const saved = readRecord('geo_permanent_upgrades');
  const ranks = getShopDefaults();
  for (const track of SHOP_TRACKS) {
    ranks[track.id] = Math.trunc(savedNumber(saved[track.id], 0, 0, track.max));
  }
  return ranks;
}

function getPurgedUpgrades(ranks: Record<string, number>): string[] {
  const slots = purgeSlots(ranks);
  if (!slots) return [];
  const candidates = [...getBaseWeapons(), ...Object.values(PASSIVES)].map((item) => item.id);
  return savedIds(readJson('geo_purged_upgrades'), candidates).slice(0, slots);
}

function getSelectedCharacter(): string {
  const id = readJson('geo_selected_character');
  return typeof id === 'string' && CHARACTER_IDS.includes(id) ? id : 'cypher';
}

function getSavedServer(): string {
  const raw = readLocal('geo_server_url')?.trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (url.username || url.password) return '';
    if (
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && window.location.protocol !== 'https:')
    ) {
      return url.origin;
    }
  } catch {
    // Forget an invalid override so the default party server is usable.
  }
  return '';
}

const permanentUpgrades = getUpgradeDefaults();

export type CacheRarity = NonNullable<Entity['chestRarity']>;
export type CacheReward = { name: string; icon: string; detail: string };
type CacheNotice = CacheReward & { rarity: CacheRarity; index: number; count: number };

export const uiState = $state({
  // Persistent Progression & Customization
  arenaId: 'pit' as ArenaId,
  credits: Math.trunc(savedNumber(readJson('geo_credits'))),
  creditsCollected: 0,
  /** Payout breakdown for the run that just ended (set by bankRunCredits). */
  lastPayout: { collected: 0, bonus: 0, total: 0 },
  /**
   * Whether this run's payout has already been doubled by a rewarded ad. Lives
   * here rather than in the game-over modal so it survives a remount and is
   * reset by the next bankRunCredits — one double per run, always.
   */
  payoutDoubled: false,
  selectedCharacter: getSelectedCharacter(),
  permanentUpgrades,
  showGrimoire: false,

  // Run Specific Defrag Modifiers
  runRerolls: 0,
  runBanishes: 0,
  runSkips: 0,
  bannedUpgradeIds: [] as string[],
  /**
   * Items the player has permanently blacklisted with PURGE ranks. Unlike
   * bannedUpgradeIds (one run) this persists, and is what makes a bad-roll run
   * recoverable across the whole save rather than only after it has gone wrong.
   */
  purgedUpgradeIds: getPurgedUpgrades(permanentUpgrades),

  // Active Overload Ability
  overloadCharge: 0,
  overloadMax: 100,
  overloadActive: false,
  overloadTimer: 0,

  // Player Stats
  health: { current: 100, max: 100 },
  xp: 0,
  xpMax: xpToAdvance(1),
  level: 1,
  score: 0,
  kills: 0,
  lastRun: null as RunRecord | null,

  // Inventory
  weaponSlots: [] as WeaponSlot[],
  passiveSlots: [] as PassiveSlot[],
  exploitSlots: [] as (ExploitDef | null)[],
  // ROOTKITS. The exploit row of the loadout bar stays completely hidden until
  // the player has earned one — three permanently-empty dashed slots taught
  // nothing except that something was missing. The first grant opens
  // ExploitUnlockModal, and dismissing it reveals the row for good.
  /**
   * False until physics, level colliders and the shader prewarm have finished.
   * The menu now paints before any of that (main.ts), so this is what stops a
   * fast tap from starting a run into a world whose walls have no colliders.
   */
  engineReady: false,
  exploitsRevealed: readJson('geo_exploits_revealed') === true,
  exploitTutorial: null as null | {
    name: string;
    icon: string;
    desc: string;
    tag: string;
    rarity: string;
  },
  // Weapon readiness (0 = just fired, 1 = ready), parallel to weaponSlots
  weaponReadiness: [] as number[],

  // Game Status
  gameState: 'MENU' as 'MENU' | 'PLAYING' | 'PAUSED' | 'GAME_OVER',
  gameTime: 0,
  isPaused: false,
  isGameOver: false,
  isVictory: false,
  // Rewarded SECOND CHANCE (portal builds): offered once per solo run at the
  // moment of death, before the game-over bookkeeping runs.
  showSecondChance: false,
  secondChanceUsed: false,
  bossHealth: { current: 0, max: 100, active: false },

  // Feedback pulses (incrementing counters restart the CSS animations)
  damageFlash: 0,

  // UI Visibility
  showSettings: false,
  showUpgrade: false,
  activeSettingsTab: 'audio' as 'audio' | 'display' | 'gameplay' | 'profile',
  upgradeChoices: [] as UpgradeOption[],

  // Multiplayer
  isMultiplayer: false,
  isHost: false,
  roomCode: '',
  networkStatus: 'disconnected' as
    | 'disconnected'
    | 'connecting'
    | 'reconnecting'
    | 'in_lobby'
    | 'connected'
    | 'waiting_for_players',
  networkError: '',
  joiningCode: '',
  launch: null as Launch | null,
  networkRecovery: '',
  rejoinSeconds: 0,
  canRematch: false,
  peerId: '',
  remotePlayersCount: 0,
  customServerUrl: getSavedServer(),

  // Chosen display name (persisted), used as this player's name in multiplayer
  playerName: Array.from((readLocal('geo_player_name') ?? '').trim().replace(/\s+/g, ' '))
    .slice(0, 12)
    .join(''),

  // Party lobby roster (pre-game): who's in, chosen characters, ready states
  lobby: {
    players: [] as {
      connectionId: string;
      slot?: number; // Older room servers supply only join order.
      name: string;
      character: string;
      ready: boolean;
      online?: boolean;
      reservation?: number;
      isHost: boolean;
    }[],
    started: false,
  },

  // Live party roster (all players incl. self) — drives the co-op teammate HUD
  // and the end-of-run scoreboard
  party: [] as {
    connectionId: string;
    badge: { number: number; color: string };
    name: string;
    hp: number;
    maxHp: number;
    level: number;
    kills: number;
    dead: boolean;
    away?: boolean;
    revivePct: number; // 0-100 while being revived
    character: string;
    isLocal: boolean;
    diving: boolean; // jacked into a breach dive — body kneeling, needs cover
  }[],

  // Settings
  fps: 60,
  showFps: false,
  usingGamepad: false,

  // Anomalies
  insideOverclockZone: false,
  // Map 1 shrine buffs (seconds remaining; ticked by ShrineSystem)
  shrineFireTimer: 0,
  shrineArmorTimer: 0,
  shrineSpeedTimer: 0,
  // MAGNA-PULSE consumable: XP magnet radius is infinite while this ticks
  magnaPulseTimer: 0,
  // Phase 1.96 JACK IN: live breach session (opens the BreachOverlay modal)
  breach: null as null | {
    nodeId: string;
    kind: 'depot' | 'armory' | 'bank' | 'relay' | 'substation' | 'stashden';
    name: string;
    icon: string;
    color: string;
    security: number; // 0-3
    overclock: boolean;
  },
  // Door prompt shown while standing at a ready node (null = none nearby)
  breachPrompt: null as null | {
    nodeId: string;
    name: string;
    icon: string;
    color: string;
    security: number;
    hasKey: boolean;
    /** This vault can hand out a ROOTKIT on a won dive (the only exploit source). */
    rootkit?: boolean;
    opened?: boolean; // true when the node has been permanently breached
  },
  // Co-op defend-the-hacker meter (1 = intact; solo never drains)
  breachShield: 1,
  // SKELETON KEY consumables held this run (auto-complete a breach)
  skeletonKeys: 0,
  // RELAY TOWER reward: all enemies move at half speed while this ticks
  relaySlowTimer: 0,
  // BREACH DIVE: active dive session (the sub-scene runs in place of the
  // arena loop while this is non-null). Modeled on `breach` above — the
  // union literal is inlined to avoid a circular import with BreachSystem.
  dive: null as null | {
    nodeId: string;
    kind: 'depot' | 'armory' | 'bank' | 'relay' | 'substation' | 'stashden';
    name: string;
    verb: string; // verb name, e.g. "EXTRACTION"
    brief: string; // one-line briefing shown on entry
    icon: string;
    color: string;
    security: number; // 0-3
    overclock: boolean;
    // TRACE IS THE CLOCK: it fills over the verb's time budget, so `trace` and
    // `secondsLeft` are two views of the same number. `traceFloor` is the
    // scrub floor — trace can be pushed back by kills, but never below this.
    trace: number;
    traceMax: number;
    traceFloor: number;
    secondsLeft: number;
    stage: string; // big directive, e.g. "CONTESTED"
    objectiveText: string; // supporting line, e.g. "Crates 3/6"
    note: string; // optional third line, e.g. "NEXT PUSH — 35% BUST"
    health: number;
    healthMax: number;
    progress: number; // objective progress bar (0..progressMax)
    progressMax: number;
    iceCount: number;
    turretCount: number;
    hurt: number; // >0 while the damage vignette plays
    banner: string; // centre-screen callout (the arena HUD is hidden mid-dive)
    bannerSeq: number;
    // Packed radar frame: [nx, nz, kind, ...] with kind
    // 0 = objective, 1 = active objective, 2 = exit, 3 = ICE.
    radar: number[];
  },
  // Brief enter/exit transition overlay (driven by DiveHUD CSS animation)
  diveTransition: null as null | 'enter' | 'exit',
  // NEON SURGE event: double XP inside this district rect while it ticks
  waypoint: null as Poi | null,
  hazardWarning: '',
  uplink: null as null | { x: number; z: number; percent: number; seconds: number; count: number },
  uplinksSecured: 0,
  squadPings: [] as { id: string; x: number; z: number; down: boolean; expires: number }[],
  // null means manual controls. An empty id requests an ally on the next input frame.
  rescueTarget: null as string | null,
  neonSurge: null as {
    name: string;
    x1: number;
    z1: number;
    x2: number;
    z2: number;
    timer: number;
  } | null,
  insideDefragZone: false,
  insideLeakZone: false,

  // Progression & unlocks
  unlocksThisRun: [] as string[], // achievement ids earned during the current run
  showRecords: false, // achievements/stats modal

  // First-run tutorial overlay (shown once, then remembered)
  showOnboarding: false,
  // "How to Play" reference — always reachable from the menu and the pause
  // screen, so a player who skipped onboarding is never stranded.
  showHowTo: false,

  // Global leaderboard: rank of the run that just ended (0 = none/unranked)
  lastRunRank: 0,
  lastRunRankTotal: 0,

  // Co-op transport: 'p2p' = direct WebRTC to every peer, 'mixed' = some peers
  // on P2P, 'relay' = all traffic through the signaling server. netRtt is the
  // best measured P2P round-trip in ms (-1 = unknown).
  netTransport: 'relay' as 'relay' | 'p2p' | 'mixed',
  netRtt: -1,
  relayRtt: -1,
  // True when the P2P link had to go through a TURN relay (CGNAT / symmetric
  // NAT). Surfaced in the HUD net chip so a TURN outage is visible rather than
  // showing up as "some players just can't connect".
  netRelayed: false,

  // Threat dial (0-10 risk/reward, persisted)
  // v3 key: LEVEL ZERO is the default again. The v2 key retired old zeroes to
  // force everyone onto 5; bumping to v3 retires those fives symmetrically, so
  // returning players land on the new default instead of keeping a dial they
  // never chose. Anyone who wants pressure raises it and that choice sticks.
  corruption: Math.trunc(
    savedNumber(readJson('geo_corruption_v3'), CORRUPTION_DEFAULT, 0, CORRUPTION_MAX),
  ),

  // FLUX Chaos Surge: which effect the roulette rolled ('' = none active)
  fluxEffect: '' as '' | 'nuke' | 'frenzy' | 'heal' | 'gold',

  // Data protocol (run modifier picked at run start)
  activeProtocolId: '' as string,
  showProtocolChoice: false,
  showProtocolTip: false,
  protocolChoices: [] as string[], // protocol ids offered

  // Kill combo + callouts
  combo: 0,
  menuShield: 0,
  bestCombo: 0,
  callout: '', // transient HUD announcement ("COMBO x100", "BOSS INBOUND")
  calloutSeq: 0, // increments to restart the animation

  // Solo pauses for a ceremony. A live party reads its rewards while moving.
  showChestCeremony: false,
  chestRewards: [] as CacheReward[],
  chestRarity: 'common' as CacheRarity,
  cacheFeed: [] as CacheNotice[],

  // Endless mode (after victory)
  showVictoryChoice: false,
  endlessMode: false,

  // Daily run
  isDailyRun: false,
  lastDailyScore: null as number | null,
  questRewards: [] as QuestReward[],

  // PWA / install
  canInstall: false,
  isStandalone: false,
  needsRefresh: false,

  // Transient notification banner (replaces alert(), which cross-origin
  // iframe embeds — i.e. game portals — silently block)
  toast: '' as string,
});

export function showToast(message: string): void {
  uiState.toast = message;
}

/** Flash a big HUD callout ("COMBO x100", "VAULT DETECTED"). */
export function announce(text: string): void {
  uiState.callout = text;
  uiState.calloutSeq++;
}
