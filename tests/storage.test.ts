import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { getSettings, loadSettings, setSetting } from '../src/core/SettingsManager.ts';
import { SHOP_TRACKS_BY_ID } from '../src/core/ShopRegistry.ts';
import {
  localKeys,
  readJson,
  readLocal,
  readRecord,
  storageAvailable,
  writeLocal,
} from '../src/core/storage.ts';

const entries = new Map<string, string>();
const store = {
  get length() {
    return entries.size;
  },
  key: (index: number) => [...entries.keys()][index] ?? null,
  getItem: (key: string) => entries.get(key) ?? null,
  setItem: (key: string, value: string) => entries.set(key, value),
  removeItem: (key: string) => entries.delete(key),
};
const browser = Object.assign(new EventTarget(), {
  localStorage: store,
  location: { protocol: 'https:', search: '' },
});

beforeEach(() => {
  Object.assign(globalThis, {
    window: browser,
    // Node runs the profile initializers without Svelte's compiler.
    $state: <T>(initial: T) => initial,
  });
});

afterEach(() => {
  Object.assign(globalThis, { window: browser });
  for (const key of localKeys()) writeLocal(key, '');
  entries.clear();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, '$state');
});

test('storage probe leaves the profile intact and broken JSON is isolated by key', () => {
  entries.set('broken', '{');
  entries.set('list', '["a"]');
  entries.set('valid', '{"value":12}');
  assert.equal(storageAvailable(), true);
  assert.deepEqual(localKeys(), ['broken', 'list', 'valid']);
  assert.equal(readJson('broken'), null);
  assert.deepEqual(readRecord('list'), {});
  assert.deepEqual(readRecord('valid'), { value: 12 });
});

test('blocked storage keeps session writes, including empty strings and settings', () => {
  Object.assign(globalThis, {
    window: {
      get localStorage() {
        throw new DOMException('Blocked', 'SecurityError');
      },
    },
  });
  assert.equal(storageAvailable(), false);
  assert.equal(readLocal('geo_server_url'), null);
  writeLocal('geo_server_url', '');
  assert.equal(readLocal('geo_server_url'), '');
  loadSettings();
  setSetting('musicEnabled', false);
  assert.equal(loadSettings().musicEnabled, false);
  assert.ok(localKeys().includes('geofighters_settings'));
  assert.equal(entries.size, 0);
});

test('a quota error preserves readable progress and lets the player earn more this session', () => {
  entries.set('geo_credits', '20');
  Object.assign(globalThis, {
    window: {
      localStorage: {
        ...store,
        setItem() {
          throw new DOMException('Full', 'QuotaExceededError');
        },
      },
    },
  });
  assert.equal(storageAvailable(), false);
  assert.equal(readLocal('geo_credits'), '20');
  writeLocal('geo_credits', '45');
  assert.equal(readLocal('geo_credits'), '45');
  assert.equal(entries.get('geo_credits'), '20');
  Object.assign(globalThis, { window: browser });
  writeLocal('geo_credits', '55');
  assert.equal(readLocal('geo_credits'), '55');
  assert.equal(entries.get('geo_credits'), '55');
  assert.equal(storageAvailable(), true);
});

test('unreadable saves are not overwritten even when the storage object permits writes', () => {
  entries.set('geo_credits', '900');
  Object.assign(globalThis, {
    window: {
      localStorage: {
        ...store,
        getItem() {
          throw new DOMException('Denied', 'SecurityError');
        },
      },
    },
  });
  writeLocal('geo_credits', '80');
  assert.equal(readLocal('geo_credits'), '80');
  assert.equal(entries.get('geo_credits'), '900');
});

test('a webview silently dropping writes uses the same in-memory fallback', () => {
  Object.assign(globalThis, { window: { localStorage: { ...store, setItem() {} } } });
  assert.equal(storageAvailable(), false);
  writeLocal('geo_onboarded', '1');
  assert.equal(readLocal('geo_onboarded'), '1');
  assert.equal(entries.size, 0);
});

test('settings keep valid choices and fill missing, malformed and out-of-range values safely', () => {
  const defaults = loadSettings();
  entries.set(
    'geofighters_settings',
    '{"masterVolume":1e999,"musicVolume":-4,"sfxVolume":110,"qualityLevel":"ultra","fpsLimit":120,"showDamageNumbers":"false","invertControls":true,"joystickSensitivity":0,"extra":12}',
  );
  assert.deepEqual(loadSettings(), {
    ...defaults,
    musicVolume: 0,
    sfxVolume: 100,
    invertControls: true,
    joystickSensitivity: 25,
  });
  const choices = {
    qualityLevel: 'low',
    showDamageNumbers: false,
    fpsLimit: 30,
    cameraZoom: 115,
    reduceMotion: true,
    reduceFlashes: true,
  };
  entries.set('geofighters_settings', JSON.stringify(choices));
  assert.deepEqual(loadSettings(), { ...defaults, ...choices });
  setSetting('showFps', true);
  assert.deepEqual(readJson('geofighters_settings'), getSettings());
  entries.set('geofighters_settings', 'null');
  assert.deepEqual(loadSettings(), defaults);
});

test('profile repair preserves known ranks, achievements and fractional run times', async () => {
  entries.set('geo_selected_character', '"constructor"');
  entries.set('geo_credits', '1e999');
  entries.set('geo_corruption_v3', '700');
  entries.set('geo_player_name', '  Player 123456789   ');
  entries.set('geo_server_url', 'https://user:password@example.org');
  entries.set('geo_exploits_revealed', '"false"');
  entries.set('geo_permanent_upgrades', '{"purge":1,"might":999,"magnet":-3,"armor":2,"other":7}');
  entries.set('geo_purged_upgrades', '[null,"missing","power_cell","power_cell","speed_boosters"]');
  entries.set(
    'geo_lifetime_stats',
    '{"kills":"7","bestTime":360.3,"runs":4,"damageDealt":1e999,"lastDailyDate":"2026-02-31"}',
  );
  entries.set('geo_unlocked_achievements', '[false,"ach_damage_50k","bad","ach_damage_50k"]');
  const { uiState } = await import('../src/core/UIState.svelte.ts');
  const progress = await import('../src/core/ProgressManager.ts');
  assert.equal(uiState.selectedCharacter, 'cypher');
  assert.equal(uiState.credits, 0);
  assert.equal(uiState.corruption, 10);
  assert.equal(uiState.playerName, 'Player 12345');
  assert.equal(uiState.customServerUrl, '');
  assert.equal(uiState.exploitsRevealed, false);
  assert.equal(uiState.permanentUpgrades.might, SHOP_TRACKS_BY_ID.might.max);
  assert.equal(uiState.permanentUpgrades.magnet, 0);
  assert.equal(uiState.permanentUpgrades.armor, 2);
  assert.equal(uiState.permanentUpgrades.other, undefined);
  assert.deepEqual(uiState.purgedUpgradeIds, ['power_cell']);
  const stats = progress.getLifetimeStats();
  assert.equal(stats.kills, 0);
  assert.equal(stats.damageDealt, 0);
  assert.equal(stats.bestTime, 360.3);
  assert.equal(stats.runs, 4);
  assert.equal(stats.lastDailyDate, '');
  assert.equal(progress.isCharacterUnlocked('lash'), true);
  assert.equal(progress.isCharacterUnlocked('rail'), true);
  assert.equal(progress.isAchievementUnlocked('bad'), false);
  assert.deepEqual(uiState.unlocksThisRun, []);
  progress.recordRunEnd(100, 2, false);
  progress.bankRunCredits(100, 2, false);
  assert.equal(readRecord('geo_lifetime_stats').runs, 5);
});

test('daily resets keep the best score and a denied write cannot double-pay a quest', async () => {
  const daily = await import('../src/core/DailyManager.ts');
  const { uiState } = await import('../src/core/UIState.svelte.ts');
  const dateKey = daily.todayKey();
  entries.set(
    'geo_daily_state',
    JSON.stringify({ dateKey: '2020-01-01', attempted: true, score: 110, bestScore: 995 }),
  );
  assert.deepEqual(daily.getDailyState(), { dateKey, attempted: false, score: 0, bestScore: 995 });
  entries.set(
    'geo_daily_quests',
    JSON.stringify({
      dateKey,
      questIds: ['q_kills_300', 'q_kills_300', 1, 'garbage', 'q_win', 'q_time_4'],
      claimed: ['q_time_4', 'invalid'],
    }),
  );
  assert.deepEqual(
    daily.getTodaysQuests().map((q) => [q.def.id, q.claimed]),
    [
      ['q_kills_300', false],
      ['q_win', false],
      ['q_time_4', true],
    ],
  );
  Object.assign(globalThis, {
    window: {
      localStorage: {
        ...store,
        setItem() {
          throw new DOMException('Full', 'QuotaExceededError');
        },
      },
    },
  });
  Object.assign(uiState, { credits: 0, kills: 300, gameTime: 250, isVictory: false });
  daily.beginDailyRun();
  assert.equal(daily.isDailyAvailable(), false);
  daily.onRunEnded();
  daily.onRunEnded();
  assert.equal(uiState.credits, 60);
  assert.equal(readLocal('geo_credits'), '60');
  assert.equal(daily.getDailyState().bestScore, 2800);
  daily.resetDailyRun();
});

test('a daily run that finishes after midnight keeps the new attempt available', async () => {
  const daily = await import('../src/core/DailyManager.ts');
  const { uiState } = await import('../src/core/UIState.svelte.ts');
  entries.set(
    'geo_daily_state',
    JSON.stringify({ dateKey: '2020-01-01', score: 40, attempted: true }),
  );
  assert.equal(daily.getDailyState().bestScore, 40);
  Object.assign(uiState, { kills: 10, gameTime: 15, isDailyRun: true, isVictory: false });
  daily.onRunEnded();
  assert.deepEqual(daily.getDailyState(), {
    dateKey: daily.todayKey(),
    attempted: false,
    score: 0,
    bestScore: 160,
  });
});

test('portable progress rejects partial saves and omits credentials, settings and app data', async () => {
  const { makeBackup, parseBackup, MAX_BACKUP_BYTES } =
    await import('../src/core/profileBackup.ts');
  entries.set('geo_arena', 'data_core');
  entries.set('geo_player_name', 'Test Pilot');
  entries.set('geo_tip_move', '1');
  entries.set('geo_breach_rules_orbit', '1');
  entries.set('geo_party_v2', 'private');
  entries.set('geo_server_url', 'https://private.invalid');
  entries.set('geo_save_synced_at', '4321');
  entries.set('geofighters_settings', '{"masterVolume":14}');
  entries.set('other_game', '{"coins":2}');
  const backup = makeBackup({
    stats: { runs: 4, kills: 129 },
    unlocked: ['ach_win_arena'],
    ranks: { might: 1 },
    credits: 245,
  });
  const file = JSON.stringify(backup);
  assert.deepEqual(parseBackup(file), backup);
  assert.ok(
    !file.includes('private') &&
      !file.includes('masterVolume') &&
      !file.includes('other_game') &&
      !file.includes('synced_at'),
  );
  assert.equal(backup.data.geo_tip_move, '1');
  for (const row of [
    { geo_party_v2: 'injected' },
    { geo_credits: undefined },
    { geo_credits: '-123' },
    { geo_lifetime_stats: '{"kills":3,"runs":-2}' },
    { geo_permanent_upgrades: '{"might":1e999}' },
    { geo_selected_character: '"constructor"' },
    { geo_daily_quests: '{"dateKey":"incorrect"}' },
    { geo_daily_state: '{}' },
    { geo_unlocked_achievements: '[2]' },
    { geo_player_name: 'one\ntwo' },
    { geo_arena: 'secret' },
    { geo_save_synced_at: '1' },
    { geofighters_settings: '{}' },
    { geo_server_url: 'http://127.0.0.1:3001' },
  ])
    assert.equal(
      parseBackup(JSON.stringify({ ...backup, data: { ...backup.data, ...row } })),
      null,
    );
  assert.equal(parseBackup(JSON.stringify({ ...backup, version: 2 })), null);
  assert.equal(parseBackup('{broken'), null);
  assert.equal(parseBackup(' '.repeat(MAX_BACKUP_BYTES) + file), null);
});

test('a failed import is rolled back and a completed import keeps one restorable previous profile', async () => {
  const { makeBackup, previousBackup, replaceProfile } =
    await import('../src/core/profileBackup.ts');
  entries.set('geo_player_name', 'Local');
  entries.set('geo_arena', 'data_core');
  entries.set('geo_server_url', 'https://scores.invalid');
  entries.set('geo_credits', '812');
  entries.set('geofighters_settings', '{"scoreSharing":"off"}');
  const current = makeBackup({
    stats: { runs: 4, kills: 90 },
    unlocked: [],
    ranks: {},
    credits: 812,
  });
  const next = structuredClone(current);
  delete next.data.geo_arena;
  next.data.geo_player_name = 'Another';
  next.data.geo_credits = '124';
  const before = new Map(entries);
  const attempt = {
    ...store,
    setItem: (key: string, value: string) => {
      if (key === 'geo_credits' && value === '124') throw new Error('Quota exceeded');
      store.setItem(key, value);
    },
  };
  Object.assign(globalThis, { window: { localStorage: attempt } });
  assert.equal(replaceProfile(next, current), false);
  assert.deepEqual(entries, before);
  Object.assign(globalThis, { window: browser });
  assert.equal(replaceProfile(next, current), true);
  assert.equal(readLocal('geo_arena'), null);
  assert.equal(readLocal('geo_player_name'), 'Another');
  assert.equal(readLocal('geo_credits'), '124');
  assert.deepEqual(previousBackup(), current);
  assert.equal(replaceProfile(previousBackup()!, next), true);
  assert.equal(readLocal('geo_arena'), 'data_core');
  assert.equal(readLocal('geo_player_name'), 'Local');
  assert.equal(readLocal('geo_credits'), '812');
  assert.equal(readLocal('geofighters_settings'), '{"scoreSharing":"off"}');
  assert.equal(readLocal('geo_server_url'), 'https://scores.invalid');
});

test('score submission respects off, anonymous and callsign choices, including duplicate callbacks', async (t) => {
  const { uiState } = await import('../src/core/UIState.svelte.ts');
  const { submitRunToLeaderboard, resetRunSubmission } = await import('../src/core/leaderboard.ts');
  Object.assign(uiState, {
    gameTime: 70,
    playerName: 'Sky',
    customServerUrl: 'https://board.example',
    kills: 599,
    level: 19,
  });
  Object.assign(globalThis, { location: browser.location });
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'location');
  });
  const posts: Record<string, unknown>[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: unknown, options: RequestInit) => {
    posts.push(JSON.parse(String(options.body)));
    return new Response(JSON.stringify({ rank: 4, total: 10 }));
  });
  loadSettings();
  resetRunSubmission();
  submitRunToLeaderboard();
  submitRunToLeaderboard();
  assert.deepEqual(
    posts.map((p) => p.name),
    ['ANON'],
  );
  assert.ok(!JSON.stringify(posts).includes('Sky'));
  resetRunSubmission();
  setSetting('scoreSharing', 'off');
  submitRunToLeaderboard();
  assert.equal(posts.length, 1);
  resetRunSubmission();
  setSetting('scoreSharing', 'named');
  submitRunToLeaderboard();
  assert.deepEqual(
    posts.map((p) => p.name),
    ['ANON', 'Sky'],
  );
});

test('last ten run reports stay newest first, restore from a save and never carry lobby identity', async () => {
  const { saveRunRecord, readRunHistory, isRunRecord } = await import('../src/core/runHistory.ts');
  const { makeBackup, parseBackup } = await import('../src/core/profileBackup.ts');
  const record = {
    at: 1,
    fighter: 'cypher',
    mode: 'coop',
    arena: 'data_core',
    corruption: 4,
    victory: false,
    cause: 'strike',
    time: 112,
    level: 13,
    score: 1150,
    kills: 30,
    combo: 11,
    damage: 875,
    protocol: 'vampiric_cache',
    weapons: [{ weaponId: 'pulse_repeater', level: 2 }],
    passives: [],
    exploits: ['hardlight_shell'],
  } as const;
  for (let i = 0; i < 12; i++)
    saveRunRecord({
      ...record,
      at: i,
      weapons: [...record.weapons],
      passives: [],
      exploits: [...record.exploits],
    });
  assert.deepEqual(
    readRunHistory().map((r) => r.at),
    [11, 10, 9, 8, 7, 6, 5, 4, 3, 2],
  );
  const save = makeBackup({ credits: 1, stats: { runs: 12, kills: 30 }, unlocked: [], ranks: {} });
  const result = parseBackup(JSON.stringify(save))!;
  assert.deepEqual(JSON.parse(result.data.geo_recent_runs), readRunHistory());
  for (const change of [
    { room: 'B123' },
    { name: 'Pilot' },
    { cause: '__proto__' },
    { cause: 'constructor' },
    { at: -1 },
    { weapons: [...record.weapons, ...record.weapons] },
    { mode: 'unknown' },
    { exploits: ['<tag>'] },
    { passives: [{ passiveId: 'foo', level: 1, player: 'confidential' }] },
  ]) {
    const bad = { ...record, ...change };
    assert.equal(isRunRecord(bad), false);
    result.data.geo_recent_runs = JSON.stringify([bad]);
    assert.equal(parseBackup(JSON.stringify(result)), null);
  }
  writeLocal('geo_recent_runs', '[{}]');
  assert.deepEqual(readRunHistory(), []);
});
