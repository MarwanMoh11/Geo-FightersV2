<script lang="ts">
  import { savedSolo } from '../../core/soloRun';
  import { uiState } from '../../core/UIState.svelte';
  import {
    getNearestLocked,
    ACHIEVEMENTS,
    doubleRunPayout,
    CREDIT_SOFT_CAP,
    CREDIT_EXCESS_RATE,
  } from '../../core/ProgressManager';
  import { getCharacter } from '../../core/CharacterRegistry';
  import { THREATS } from '../../core/runHistory';
  import { returnPartyToLobby } from '../../core/net/party';
  import { resetRun } from '../../core/runReset';
  import { setGameState } from '../../core/GameState';
  import { requestMidgameAd, requestRewardedAd, isRewardedAvailable } from '../../core/portal';
  import { playMenuClick } from '../../core/audio';
  import { haptics } from '../../core/haptics';
  import Modal from '../Modal.svelte';
  import FighterArt from '../menu/FighterArt.svelte';
  import Icon from '../Icon.svelte';
  import RunStats from './RunStats.svelte';
  import RunReport from './RunReport.svelte';
  import './run-dialog.css';

  let open = $derived(uiState.gameState === 'GAME_OVER');
  let party = $derived(uiState.isMultiplayer);
  let run = $derived(uiState.lastRun);
  let threat = $derived(
    !uiState.isVictory && !run?.victory && run?.cause ? THREATS[run.cause] : null,
  );
  let daily = $derived(run?.mode === 'daily' || uiState.lastDailyScore != null);
  let parkedRun = $derived(open && daily && !!savedSolo());
  let mode = $derived(
    party ? 'Co-op' : daily ? 'Daily run' : uiState.endlessMode ? 'Endless' : 'Survival',
  );
  let fighter = $derived(getCharacter(uiState.selectedCharacter));
  let reconnecting = $derived(uiState.networkStatus === 'reconnecting');
  let pending = $state<'' | 'ad' | 'menu' | 'play' | 'lobby'>('');
  let notice = $state('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let payout = $derived(uiState.lastPayout);
  let questTotal = $derived(uiState.questRewards.reduce((sum, q) => sum + q.reward, 0));
  let banked = $derived(payout.total * (uiState.payoutDoubled ? 2 : 1) + questTotal);
  let canDouble = $derived(payout.total > 0 && !uiState.payoutDoubled && isRewardedAvailable());
  const number = new Intl.NumberFormat('en-US');

  $effect(() => {
    if (!open) {
      pending = '';
      notice = '';
    }
    return () => clearTimeout(timer);
  });

  // A party can return to the lobby while a portal callback is outstanding.
  // A late callback must not reset a fresh run or pay a different result.
  function doublePayout() {
    if (!open || pending || !canDouble) return;
    const result = payout;
    pending = 'ad';
    notice = '';
    playMenuClick();
    haptics.select();
    let settled = false;
    function finish(rewarded: boolean) {
      if (settled || !open || payout !== result || pending !== 'ad') return;
      settled = true;
      pending = '';
      if (rewarded) {
        doubleRunPayout();
        haptics.select();
      } else {
        notice = 'The ad didn’t finish. Your original credits are safe.';
      }
    }
    requestRewardedAd(
      () => finish(true),
      () => finish(false),
    );
  }

  // Keep the interstitial at the user-initiated break between runs. The
  // portal calls back immediately when no ad provider is present.
  function leave(destination: 'menu' | 'play') {
    if (!open || pending || (destination === 'play' && party)) return;
    const result = payout;
    playMenuClick();
    haptics.select();
    pending = destination;
    notice = '';
    requestMidgameAd(() => {
      if (!open || payout !== result || pending !== destination) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!open || payout !== result) return;
        resetRun();
        if (destination === 'play') setGameState('PLAYING');
      }, 150);
    });
  }

  function rematch() {
    if (!open || pending || !uiState.isHost || !uiState.canRematch || reconnecting) return;
    playMenuClick();
    haptics.select();
    notice = '';
    pending = 'lobby';
    returnPartyToLobby();
    timer = setTimeout(() => {
      pending = '';
      notice = 'The lobby didn’t respond. Try again.';
    }, 4000);
  }

  let earned = $derived(
    uiState.unlocksThisRun.map((id) => ACHIEVEMENTS.find((a) => a.id === id)).filter((a) => !!a),
  );
  let nearest = $derived.by(() => {
    if (!open) return [];
    // A rewarded payout can unlock a new fighter or weapon while this
    // screen is open. The progress manager's lifetime stats are not reactive.
    void uiState.payoutDoubled;
    return getNearestLocked(3);
  });
  let scoreboard = $derived(
    party && uiState.party.length > 1
      ? [...uiState.party].sort((a, b) => b.kills - a.kills || a.badge.number - b.badge.number)
      : [],
  );
</script>

<Modal
  {open}
  eyebrow="{mode} · {fighter.name}"
  title={uiState.isVictory ? 'Corruption purged' : 'Run over'}
  size="lg"
  tone={uiState.isVictory ? 'green' : 'pink'}
  dismissible={false}
  class="run-dialog results-dialog"
>
  {#snippet readout()}
    <div class="score">
      <span><Icon name="star" /> {daily ? 'Daily score' : 'Score'}</span>
      <strong class="tnum">{number.format(uiState.lastDailyScore ?? uiState.score)}</strong>
    </div>
  {/snippet}

  <RunStats />
  {#if threat}
    <div class="defeat-tip">
      <strong><Icon name="skull" /> Final hit · {threat.name}</strong>
      <span>{threat.tip}</span>
    </div>
  {/if}
  {#if run}
    <RunReport {run} disabled={!!pending} />
  {/if}
  <div class="report">
    <div class="column">
      <section class="payout">
        <h3>
          Credits banked <strong class="payout-total tnum"
            ><Icon name="coin" /> {number.format(banked)}</strong
          >
        </h3>
        {#if banked}
          <dl>
            <div>
              <dt>From pickups</dt>
              <dd>{number.format(payout.collected)}</dd>
            </div>
            <div>
              <dt>{uiState.isVictory ? 'Extraction bonus' : 'Depth bonus'}</dt>
              <dd>+{number.format(payout.bonus)}</dd>
            </div>
            {#each uiState.questRewards as quest (quest.id)}
              <div class="paid-quest">
                <dt><Icon name="target" /> {quest.description}</dt>
                <dd>+{number.format(quest.reward)}</dd>
              </div>
            {/each}
            {#if uiState.payoutDoubled}
              <div>
                <dt>Ad bonus</dt>
                <dd>+{number.format(payout.total)}</dd>
              </div>
            {/if}
          </dl>
          {#if uiState.creditsCollected > CREDIT_SOFT_CAP}
            <p class="rate">
              First {CREDIT_SOFT_CAP} in full, then {Math.round(CREDIT_EXCESS_RATE * 100)}% of the
              rest.
            </p>
          {/if}
        {:else}
          <p>Pick up credits in the arena to spend on permanent upgrades.</p>
        {/if}
        <div class="wallet">
          Wallet <span class="tnum"><Icon name="coin" />{number.format(uiState.credits)}</span>
        </div>

        {#if canDouble}
          <button class="ui-btn double-btn" disabled={!!pending} onclick={doublePayout}>
            <Icon name="play" />
            <span
              >{pending === 'ad'
                ? 'Loading ad…'
                : 'Watch an ad for +' + number.format(payout.total) + ' credits'}</span
            >
          </button>
        {/if}
      </section>
      {#if uiState.lastRunRank > 0}
        <div class="rank-badge" class:podium={uiState.lastRunRank <= 3}>
          <Icon name="globe" />Global rank
          <strong class="tnum">#{number.format(uiState.lastRunRank)}</strong>
          {#if uiState.lastRunRankTotal > 0}
            <span>of {number.format(uiState.lastRunRankTotal)}</span>
          {/if}
        </div>
      {/if}
      {#if earned.length}
        <section>
          <h3 class="earned"><Icon name="trophy" /> Unlocked this run</h3>
          {#each earned as achievement (achievement.id)}
            <div class="award">
              <strong>{achievement.name}</strong>
              {#if achievement.unlock}<span>{achievement.unlock.label} unlocked</span>{/if}
            </div>
          {/each}
        </section>
      {/if}
    </div>

    <div class="column">
      {#if scoreboard.length}
        <section class="squad-section">
          <h3><Icon name="friends" /> Squad scoreboard</h3>
          <ol class="squad-board">
            {#each scoreboard as member, i (member.connectionId)}
              <li
                class="squad-row"
                class:me={member.isLocal}
                data-seat={member.badge.number}
                style:--seat-color={member.badge.color}
              >
                <span class="squad-rank tnum">#{i + 1}</span>
                <span class="squad-fighter">
                  <FighterArt fighter={getCharacter(member.character)} />
                  <b class="seat-number" role="img" aria-label="Seat {member.badge.number}">
                    {member.badge.number}
                  </b>
                </span>
                <span class="squad-name" title={member.name}
                  >{member.name}{member.isLocal ? ' (you)' : ''}</span
                >
                <span class="squad-kills tnum"
                  ><Icon name="skull" /> {member.kills}<span class="sr-only"> kills</span></span
                >
                <span class="squad-lv tnum">Lv {member.level}</span>
              </li>
            {/each}
          </ol>
        </section>
      {/if}
      {#if nearest.length}
        <section class="next">
          <h3><Icon name="unlock" /> Next unlocks</h3>
          {#each nearest as goal (goal.def.id)}
            {@const pct = Math.floor(goal.pct * 100)}
            <div class="unlock-row">
              <div>
                <strong>{goal.def.description}</strong>
                <span class="tnum">{pct === 0 && goal.pct > 0 ? '<1' : pct}%</span>
              </div>
              {#if goal.def.unlock}<span class="unlock-target">{goal.def.unlock.label}</span>{/if}
              <div class="ui-meter" aria-hidden="true">
                <div class="ui-meter-fill" style:width="{pct}%"></div>
              </div>
            </div>
          {/each}
        </section>
      {:else if !scoreboard.length}
        <div class="complete">
          <div class="ship"><FighterArt {fighter} /></div>
          <strong>All achievements unlocked</strong>
        </div>
      {/if}
    </div>
  </div>

  {#snippet footer()}
    <div class="result-footer" aria-busy={!!pending}>
      {#if notice}<p class="notice" role="status">{notice}</p>{/if}
      <div class="actions">
        <button
          class="ui-btn"
          class:ghost={!parkedRun && (!party || uiState.canRematch)}
          class:primary={parkedRun || (party && !uiState.canRematch)}
          onclick={() => leave('menu')}
          disabled={!!pending}
        >
          {pending === 'menu' ? 'Leaving…' : 'Main menu'}
        </button>
        {#if party && uiState.canRematch}
          {#if uiState.isHost}
            <button
              class="ui-btn primary lg again"
              onclick={rematch}
              disabled={!!pending || reconnecting}
            >
              {reconnecting
                ? 'Reconnecting…'
                : pending === 'lobby'
                  ? 'Opening lobby…'
                  : 'Return to lobby'}
            </button>
          {:else}
            <span class="waiting" role="status"
              >{reconnecting
                ? 'Reconnecting to your party…'
                : 'Waiting for the host to return to the lobby.'}</span
            >
          {/if}
        {:else if !party && !parkedRun}
          <button
            class="ui-btn primary lg again"
            onclick={() => leave('play')}
            disabled={!!pending}
          >
            <Icon name="play" />{pending === 'play'
              ? 'Starting…'
              : daily
                ? 'Play survival'
                : uiState.isVictory
                  ? 'Run it back'
                  : 'Play again'}
          </button>
        {/if}
      </div>
    </div>
  {/snippet}
</Modal>

<style>
  .score {
    display: grid;
    justify-items: end;
    color: #ffdc76;
    gap: 0.12rem;
  }
  .score span {
    display: flex;
    align-items: center;
    gap: 0.32rem;
    font: 700 0.79rem/1.2 var(--font-body);
  }
  .score strong {
    font-size: 1.42rem;
    line-height: 1.1;
  }
  .defeat-tip {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.25rem 0.75rem;
    margin-top: 0.55rem;
    padding: 0.52rem 0.78rem;
    border-radius: 0.6rem;
    background: linear-gradient(95deg, #fa538320, #fa538307);
    font: 550 0.84rem/1.35 var(--font-body);
    color: #dbe8fa;
  }
  .defeat-tip strong {
    display: flex;
    align-items: center;
    gap: 0.38rem;
    color: #ff9dbb;
    font-weight: 800;
  }
  .defeat-tip :global(svg) {
    font-size: 1.25em;
  }
  @media (max-width: 420px), (max-height: 490px) {
    .defeat-tip {
      padding: 0.45rem 0.6rem;
      font-size: 0.78rem;
    }
  }
  .report {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
    gap: 1.24rem;
    margin-top: 1.1rem;
    color: var(--color-text-main);
    font: 550 0.84rem/1.36 var(--font-body);
  }
  .column {
    display: grid;
    align-content: start;
    gap: 0.95rem;
  }
  h3,
  .rank-badge,
  .squad-kills,
  .wallet,
  .tnum,
  .payout dl div,
  .unlock-row > div:first-child {
    display: flex;
    align-items: center;
    gap: 0.44rem;
  }
  h3 {
    margin: 0 0 0.55rem;
    font-size: 0.96rem;
    font-weight: 800;
    color: #dbe8fb;
  }
  h3 :global(svg) {
    font-size: 1.28em;
    color: #80deff;
  }
  .payout {
    padding: 0.9rem 1rem;
    border-radius: 0.78rem;
    background: linear-gradient(128deg, #3830439e, #28213660);
    border: 1px solid #ffcf6a66;
  }
  .payout-total,
  .earned,
  .earned :global(svg),
  .payout-total :global(svg) {
    color: #ffdd79;
  }
  .payout-total {
    font-size: 1.35rem;
    margin-left: auto;
  }
  .payout-total :global(svg) {
    font-size: 1em;
  }
  .payout dl {
    margin: 0;
    display: grid;
    gap: 0.29rem;
  }
  .payout dl div,
  .wallet,
  .unlock-row > div:first-child {
    justify-content: space-between;
  }
  .payout dl,
  .payout p,
  .rank-badge span,
  .squad-row,
  .waiting {
    color: var(--color-text-dim);
  }
  .payout p,
  .notice {
    margin: 0;
  }
  .paid-quest {
    color: #67f5c8;
    gap: 0.45rem;
  }
  .paid-quest :global(svg) {
    vertical-align: middle;
  }
  .payout .rate {
    margin-top: 0.38rem;
    font-size: 0.78rem;
    color: #ffe7a9;
  }
  dd {
    margin: 0;
    font: 700 1em/1.2 var(--font-mono);
  }
  .wallet {
    border-top: 1px solid #ffdf8a3d;
    margin-top: 0.65rem;
    padding-top: 0.6rem;
    font-weight: 750;
  }
  .wallet :global(svg) {
    color: #ffdc76;
    font-size: 1.2em;
  }
  .double-btn {
    width: 100%;
    margin-top: 0.79rem;
    background: #ffd76a1f;
    border-color: #ffda7e82;
    color: #ffe195;
  }
  .rank-badge,
  .award,
  .unlock-row,
  .squad-row {
    border: 1px solid #95b2ed38;
    border-radius: 0.58rem;
    background: #14213c;
    padding: 0.58rem 0.68rem;
  }
  .rank-badge {
    flex-wrap: wrap;
    font-weight: 700;
    justify-content: center;
  }
  .rank-badge strong {
    font-size: 1.12rem;
  }
  .rank-badge.podium {
    color: #ffdb76;
  }
  .award {
    display: grid;
    gap: 0.15rem;
  }
  .award strong {
    font-size: 0.81rem;
    color: #ffdb76;
  }
  .award span {
    font-size: 0.8rem;
  }
  .award + .award,
  .unlock-row + .unlock-row {
    margin-top: 0.32rem;
  }
  .squad-board {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 0.28rem;
  }
  .squad-row {
    display: grid;
    align-items: center;
    grid-template-columns: auto 2.45rem minmax(0, 1fr) auto auto;
    gap: 0.6rem;
    padding-block: 0.36rem;
  }
  .squad-row.me {
    background: #122e43;
    border-color: #46d5ff82;
  }
  .squad-fighter {
    position: relative;
    height: 1.72rem;
  }
  .squad-fighter .seat-number {
    --seat-size: 14px;
    --seat-font: 10px;
    position: absolute;
    bottom: -2px;
    left: -4px;
    box-shadow: 0 0 0 1px #071425;
  }
  .squad-name {
    color: #eef7ff;
    font-weight: 750;
    text-overflow: ellipsis;
    white-space: nowrap;
    overflow: hidden;
  }
  .squad-row.me .squad-name {
    color: #83e7ff;
  }
  .squad-kills {
    color: #ffffff;
    gap: 0.32rem;
    font-weight: 700;
  }
  .squad-lv,
  .squad-rank {
    font-size: 0.78rem;
  }
  .unlock-row > div:first-child {
    align-items: start;
  }
  .unlock-row strong {
    font-weight: 650;
  }
  .unlock-row .tnum {
    font-weight: 800;
    color: #80e7ff;
  }
  .unlock-target {
    display: block;
    margin-block: 0.16rem 0.38rem;
    font: 700 0.76rem/1.27 var(--font-body);
    color: #ffdf8a;
  }
  .ui-meter {
    height: 5px;
    margin-top: 0.36rem;
    background: #3a4d69;
  }
  .complete {
    display: grid;
    place-items: center;
    color: #ffdc76;
    gap: 0.32rem;
  }
  .ship {
    width: 8rem;
    height: 5.5rem;
  }
  .result-footer {
    width: 100%;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    width: 100%;
  }
  .ui-btn.again {
    flex: 1.65;
  }
  .waiting {
    font: 650 0.83rem/1.32 var(--font-body);
    flex: 1.65;
  }
  .notice {
    font: 600 0.84rem/1.3 var(--font-body);
    color: #ffdc86;
    margin-bottom: 0.6rem;
    text-align: center;
  }
  @media (max-width: 700px) and (min-height: 491px), (max-width: 540px) {
    .report {
      grid-template-columns: minmax(0, 1fr);
      gap: 0.92rem;
    }
    .score strong {
      font-size: 1.12rem;
    }
    .score span {
      font-size: 0.7rem;
    }
    .column {
      display: contents;
    }
    .squad-section {
      order: -1;
    }
  }
  @media (max-width: 390px), (max-height: 490px) {
    .report {
      font-size: 0.78rem;
      margin-top: 0.8rem;
    }
    .payout {
      padding: 0.67rem;
    }
    .payout-total {
      font-size: 1.15rem;
    }
    .squad-row {
      gap: 0.4rem;
      grid-template-columns: auto 1.95rem minmax(0, 1fr) auto auto;
      padding-inline: 0.52rem;
    }
    .squad-lv,
    .squad-rank {
      font-size: 0.72rem;
    }
    .squad-fighter {
      height: 1.44rem;
    }
    .rank-badge,
    .unlock-row,
    .award {
      padding: 0.5rem 0.6rem;
    }
    .waiting {
      font-size: 0.76rem;
    }
    .actions {
      gap: 0.54rem;
    }
    h3 {
      font-size: 0.87rem;
    }
  }
  @media (max-height: 490px) and (min-width: 541px) {
    .report {
      gap: 0.78rem;
    }
    .column {
      gap: 0.65rem;
    }
    .payout {
      padding-block: 0.45rem;
    }
    .payout dl {
      gap: 0.2rem;
    }
    .wallet {
      margin-top: 0.4rem;
      padding-top: 0.38rem;
    }
    .squad-row {
      padding-block: 0.1rem;
    }
    .squad-board {
      gap: 0.21rem;
    }
    .award {
      display: flex;
      align-items: center;
      gap: 0.42rem;
      flex-wrap: wrap;
    }
    h3 {
      margin-bottom: 0.32rem;
    }
    .score strong {
      font-size: 1.1rem;
    }
    .score span {
      font-size: 0.71rem;
    }
  }
  @media (max-height: 490px) and (min-width: 541px) and (max-width: 670px) {
    .squad-row {
      grid-template-columns: auto minmax(0, 1fr) auto auto;
      padding-block: 0.23rem;
    }
    .squad-fighter {
      display: none;
    }
  }
  @media (max-width: 365px) {
    .score strong {
      font-size: 0.96rem;
    }
    .waiting {
      flex: 1.35;
    }
    .ui-btn.again {
      flex: 1.45;
      font-size: 0.85rem;
    }
  }
</style>
