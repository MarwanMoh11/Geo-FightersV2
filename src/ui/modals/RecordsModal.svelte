<script lang="ts">
  import { tabKeys } from '../controls/tabKeys';
  const id = $props.id();
  import { uiState } from '../../core/UIState.svelte.ts';
  import {
    type LifetimeStats,
    ACHIEVEMENTS,
    isAchievementUnlocked,
    getLifetimeStats,
  } from '../../core/ProgressManager';
  import { getTodaysQuests } from '../../core/DailyManager';
  import { playMenuClick } from '../../core/audio';
  import { fetchLeaderboard, type LeaderboardEntry } from '../../core/leaderboard';
  import { getCharacter } from '../../core/CharacterRegistry';
  import { readRunHistory, HISTORY_LIMIT } from '../../core/runHistory';
  import Modal from '../Modal.svelte';
  import Icon from '../Icon.svelte';
  import FighterArt from '../menu/FighterArt.svelte';
  import RunReport from './RunReport.svelte';

  let tab = $state<'achievements' | 'stats' | 'global'>('achievements');

  // Snapshot when opened (stats don't change while the modal is up)
  let stats = $derived(uiState.showRecords ? getLifetimeStats() : null);
  let quests = $derived(uiState.showRecords ? getTodaysQuests() : []);
  let recent = $derived(uiState.showRecords && tab === 'stats' ? readRunHistory() : []);

  // Refresh once per visit and ignore a response after the dialog closes.
  let request = 0;
  let board = $state<LeaderboardEntry[]>([]);
  let boardState = $state<'idle' | 'loading' | 'loaded' | 'empty' | 'error'>('idle');

  async function loadBoard() {
    const run = ++request;
    boardState = 'loading';
    try {
      const entries = await fetchLeaderboard(25);
      if (run !== request) return;
      board = entries;
      boardState = entries.length ? 'loaded' : 'empty';
    } catch {
      if (run === request) boardState = 'error';
    }
  }

  $effect(() => {
    if (!uiState.showRecords) {
      request++;
      boardState = 'idle';
      board = [];
      return;
    }
    if (tab === 'global' && boardState === 'idle') {
      loadBoard();
    }
  });

  function close() {
    playMenuClick();
    uiState.showRecords = false;
  }

  const fmt = (n: number) => n.toLocaleString('en-US');
  const mmss = (s: number) =>
    `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  const TABS = [
    { id: 'achievements', label: 'Unlocks' },
    { id: 'stats', label: 'Stats' },
    { id: 'global', label: 'Global' },
  ] as const;

  let unlockedCount = $derived(
    stats ? ACHIEVEMENTS.filter((a) => isAchievementUnlocked(a.id)).length : 0,
  );

  const STAT_ROWS = [
    { key: 'Enemies destroyed', get: (s: LifetimeStats) => fmt(s.kills) },
    { key: 'Damage dealt', get: (s: LifetimeStats) => fmt(Math.round(s.damageDealt)) },
    { key: 'Runs', get: (s: LifetimeStats) => fmt(s.runs) },
    { key: 'Wins', get: (s: LifetimeStats) => fmt(s.wins) },
    { key: 'Chests opened', get: (s: LifetimeStats) => fmt(s.chestsOpened) },
    { key: 'Evolutions', get: (s: LifetimeStats) => fmt(s.evolutions) },
    { key: 'Credits earned', get: (s: LifetimeStats) => fmt(s.creditsEarned) },
    { key: 'Vaults cracked', get: (s: LifetimeStats) => fmt(s.vaultsCracked) },
    { key: 'Best time', get: (s: LifetimeStats) => mmss(s.bestTime) },
    { key: 'Best level', get: (s: LifetimeStats) => fmt(s.bestLevel) },
    { key: 'Best run kills', get: (s: LifetimeStats) => fmt(s.bestKills) },
    { key: 'Daily streak', get: (s: LifetimeStats) => fmt(s.dailyStreak) },
  ];
</script>

<Modal
  open={uiState.showRecords && !!stats}
  eyebrow="Career"
  title="Records"
  size="md"
  tone="gold"
  class="records-dialog"
  backdropClose
  onclose={close}
>
  {#snippet readout()}
    <span class="ui-chip gold tnum"
      ><Icon name="trophy" /> {unlockedCount}/{ACHIEVEMENTS.length}</span
    >
  {/snippet}

  <div class="ui-tabs" role="tablist" aria-label="Records sections">
    {#each TABS as t (t.id)}
      <button
        class="ui-tab"
        role="tab"
        id="{id}-tab-{t.id}"
        aria-controls="{id}-content"
        tabindex={tab === t.id ? 0 : -1}
        onkeydown={tabKeys}
        aria-selected={tab === t.id}
        onclick={() => (tab = t.id)}
      >
        {t.label}
      </button>
    {/each}
  </div>

  <div
    class="tab-body"
    id="{id}-content"
    role="tabpanel"
    aria-labelledby="{id}-tab-{tab}"
    tabindex="0"
  >
    {#if stats}
      {#if tab === 'achievements'}
        {#if quests.length > 0}
          <h3 class="section-label">Today's quests</h3>
          {#each quests as q (q.def.id)}
            <div class="ach-row" class:done={q.claimed}>
              <span class="ach-check" aria-hidden="true"
                ><Icon name={q.claimed ? 'check' : 'target'} /></span
              >
              <div class="ach-info">
                <span class="ach-name">{q.def.description}</span>
                <span class="ach-desc">{q.def.reward} credits</span>
              </div>
            </div>
          {/each}
          <h3 class="section-label">Achievements</h3>
        {/if}

        {#each ACHIEVEMENTS as a (a.id)}
          {@const unlockedNow = isAchievementUnlocked(a.id)}
          {@const pct = Math.min(1, a.progress(stats) / a.target)}
          <div class="ach-row" class:done={unlockedNow}>
            <span class="ach-check" aria-hidden="true"
              ><Icon name={unlockedNow ? 'trophy' : 'lock'} /></span
            >
            <div class="ach-info">
              <span class="ach-name">{a.name}</span>
              <span class="ach-desc">
                {a.description}{a.unlock ? ` → ${a.unlock.label}` : ''}
              </span>
              {#if !unlockedNow}
                <div class="ach-progress">
                  <div class="ui-meter">
                    <div
                      class="ui-meter-fill gold-fill"
                      style="width: {Math.round(pct * 100)}%"
                    ></div>
                  </div>
                  <span class="ach-pct tnum">{Math.floor(pct * 100)}%</span>
                </div>
              {/if}
            </div>
          </div>
        {/each}
      {:else if tab === 'stats'}
        <h3 class="section-label">Lifetime</h3>
        <div class="stats-grid">
          {#each STAT_ROWS as row (row.key)}
            <div class="s">
              <span class="k">{row.key}</span>
              <span class="v tnum">{row.get(stats)}</span>
            </div>
          {/each}
        </div>
        <section class="history" aria-labelledby="{id}-history">
          <h3 id="{id}-history">Recent runs</h3>
          {#if recent.length}
            <p>Up to {HISTORY_LIMIT} runs, newest first. Select a run to see its loadout.</p>
            <ol class="history-list">
              {#each recent as run (run)}
                <li><RunReport {run} archived /></li>
              {/each}
            </ol>
          {:else}
            <p>Finish a run to see your score and final loadout here.</p>
          {/if}
        </section>
      {:else}
        <!-- GLOBAL LEADERBOARD -->
        <div class="board-intro">
          <strong>Top runs</strong>
          <span>10 points per second, 1 per kill and 2,000 for a win.</span>
        </div>
        <div class="lb-head">
          <span class="lb-col rank">#</span>
          <span class="lb-col who">Fighter</span>
          <span class="lb-col time">Time</span>
          <span class="lb-col num kills">Kills</span>
          <span class="lb-col num">Score</span>
        </div>
        {#if boardState === 'loading'}
          <div class="lb-note"><span class="spin"></span> Fetching global runs…</div>
        {:else if boardState === 'error'}
          <div class="lb-note">
            Couldn't reach the leaderboard server.
            <button class="ui-btn ghost retry" onclick={loadBoard}>Retry</button>
          </div>
        {:else if boardState === 'empty'}
          <div class="lb-note">No runs posted yet — be the first. Survive past 0:30 to rank.</div>
        {:else}
          {#each board as e, i (i)}
            <div class="lb-row" class:top={i < 3}>
              <span class="lb-col rank tnum">{i + 1}</span>
              <span class="lb-col who">
                <span class="lb-char" title={getCharacter(e.character).name}
                  ><FighterArt fighter={getCharacter(e.character)} /></span
                >
                <span class="lb-player">
                  <span class="lb-name" title={e.name}>{e.name}</span>
                  <small>{getCharacter(e.character).name} · Lv {e.level}</small>
                </span>
                {#if e.victory}<span class="lb-win" title="Victory"><Icon name="trophy" /></span
                  >{/if}
              </span>
              <span class="lb-col time tnum">{mmss(e.time)}</span>
              <span class="lb-col num kills tnum">{fmt(e.kills)}</span>
              <strong class="lb-col num tnum">{fmt(e.score)}</strong>
            </div>
          {/each}
        {/if}
      {/if}
    {/if}
  </div>

  {#snippet footer()}
    <button class="ui-btn primary" onclick={close}>Close</button>
  {/snippet}
</Modal>

<style>
  .tab-body {
    margin-top: var(--sp-4);
    min-height: 16rem;
  }

  .section-label {
    margin: 1rem 0 0.4rem;
    font-family: var(--font-mono);
    font-size: var(--fs-micro);
    font-weight: 700;
    letter-spacing: 0.2em;
    text-transform: uppercase;
    color: var(--color-text-dim);
  }
  .section-label:first-child {
    margin-top: 0;
  }

  /* ---- Achievements ---- */
  .ach-row {
    display: flex;
    align-items: flex-start;
    gap: 0.7rem;
    padding: 0.6rem 0.7rem;
    margin-bottom: 0.35rem;
    border-radius: var(--r-sm);
    background: var(--surface-2);
    border: 1px solid var(--color-border);
  }
  .ach-row.done {
    border-color: rgba(255, 216, 77, 0.35);
    background: rgba(255, 216, 77, 0.07);
  }
  .ach-check {
    flex: 0 0 auto;
    font-size: 1rem;
    line-height: 1.3;
  }
  .ach-info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  .ach-name {
    font-size: var(--fs-label);
    font-weight: 700;
    color: var(--color-text-main);
  }
  .ach-desc {
    font-size: var(--fs-micro);
    line-height: 1.4;
    color: var(--color-text-dim);
  }
  .ach-progress {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-top: 0.3rem;
  }
  .ach-progress .ui-meter {
    flex: 1;
    height: 4px;
  }
  .gold-fill {
    background: linear-gradient(90deg, #8a6b1f, var(--color-gold));
  }
  .ach-pct {
    flex: 0 0 auto;
    font-size: var(--fs-micro);
    font-weight: 700;
    color: var(--color-gold);
  }

  /* ---- Stats ---- */
  .stats-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.25rem;
  }
  .history {
    margin-top: 1.25rem;
  }
  .history h3 {
    margin: 0;
    font: 750 1rem/1.35 var(--font-body);
    color: var(--color-text-main);
  }
  .history p {
    margin: 0.18rem 0 0.72rem;
    color: #b7cbe5;
    font-size: 0.8rem;
    line-height: 1.38;
  }
  .history-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 0.46rem;
  }
  .s {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.12rem 0.65rem;
    flex-wrap: wrap;
    overflow-wrap: anywhere;
    padding: 0.55rem 0.7rem;
    border-radius: var(--r-sm);
    background: var(--surface-2);
    border: 1px solid var(--color-border);
  }
  .k {
    font-size: 0.76rem;
    color: #b7cbe5;
  }
  .v {
    font-size: 0.85rem;
    font-weight: 700;
    color: var(--color-text-main);
  }

  /* ---- Leaderboard ---- */
  .lb-head,
  .lb-row {
    display: grid;
    grid-template-columns: 1.4rem minmax(0, 1fr) 4.3rem 4.4rem 5rem;
    align-items: center;
    gap: 0.4rem;
    padding: 0.5rem 0.6rem;
  }
  .board-intro {
    margin: var(--sp-4) 0;
    padding: 0 0.5rem;
    display: grid;
    gap: 0.3rem;
    font-size: var(--fs-caption);
    color: var(--color-text-dim);
  }
  .board-intro strong {
    font-family: var(--font-heading);
    font-size: var(--fs-label);
    color: var(--color-text-main);
  }
  .lb-char {
    display: flex;
    align-items: center;
    width: 2.5rem;
    flex: none;
  }
  .lb-player {
    display: grid;
    min-width: 0;
    gap: 0.15rem;
  }
  .lb-player small {
    font-size: 0.69rem;
    white-space: nowrap;
    color: var(--color-text-dim);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .lb-win,
  .done .ach-check {
    color: var(--color-gold);
  }
  .lb-head {
    font-family: var(--font-mono);
    font-size: var(--fs-micro);
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--color-text-faint);
    border-bottom: 1px solid var(--color-border);
  }
  .lb-row {
    margin-top: 0.25rem;
    border-radius: var(--r-sm);
    background: var(--surface-2);
    border: 1px solid var(--color-border);
    font-size: var(--fs-caption);
  }
  .lb-row.top {
    border-color: rgba(255, 216, 77, 0.35);
    background: rgba(255, 216, 77, 0.07);
  }
  .lb-row.top .rank {
    color: var(--color-gold);
    font-weight: 800;
  }
  .lb-col.rank {
    color: var(--color-text-dim);
    font-weight: 700;
  }
  .lb-col.who {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    min-width: 0;
  }
  .lb-name {
    min-width: 0;
    font-weight: 700;
    color: var(--color-text-main);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .lb-col.time,
  .lb-col.num {
    text-align: right;
    color: var(--color-text-dim);
  }
  .lb-row strong.num {
    color: var(--color-text-main);
  }
  @media (max-width: 540px) {
    .lb-col.kills {
      display: none;
    }
    .lb-head,
    .lb-row {
      grid-template-columns: 1.1rem minmax(0, 1fr) 3.7rem 4.5rem;
      gap: 0.27rem;
      padding: 0.55rem 0.35rem;
    }
    .lb-char {
      display: none;
    }
  }
  .lb-note {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.7rem;
    padding: 2rem 1rem;
    font-size: var(--fs-caption);
    line-height: 1.5;
    text-align: center;
    color: var(--color-text-dim);
  }
  .ui-btn.retry {
    flex: 0 0 auto;
  }
  .spin {
    width: 16px;
    height: 16px;
    border: 2px solid rgba(255, 255, 255, 0.14);
    border-top-color: var(--color-primary);
    border-radius: 50%;
    animation: spin 0.9s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (max-width: 499px) {
    .s {
      padding: 0.36rem 0.46rem;
      flex-direction: column;
      justify-content: start;
      line-height: 1.26;
    }
    .k {
      font-size: 0.72rem;
    }
  }
  @media (max-height: 490px) {
    :global(.modal-root.records-dialog .grab) {
      display: none;
    }
    :global(.modal-root.records-dialog .head) {
      padding-block: 0.3rem;
    }
    :global(.modal-root.records-dialog .ui-title) {
      font-size: 1.05rem;
    }
    :global(.modal-root.records-dialog .foot) {
      padding-block: 0.4rem max(0.4rem, var(--safe-bottom));
    }
  }
</style>
