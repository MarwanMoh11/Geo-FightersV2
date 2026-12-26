<script lang="ts">
  import { untrack } from 'svelte';
  import { uiState } from '../core/UIState.svelte';
  import { setGameState } from '../core/GameState';
  import { playMenuClick } from '../core/audio';
  import { haptics } from '../core/haptics';
  import Icon from './Icon.svelte';
  import BreachPrompt from './BreachPrompt.svelte';
  import Vitals from './hud/Vitals.svelte';
  import TeamStatus from './hud/TeamStatus.svelte';

  let playing = $derived(uiState.gameState === 'PLAYING');
  let covered = $derived(
    uiState.showOnboarding ||
      uiState.showUpgrade ||
      uiState.showSettings ||
      uiState.showHowTo ||
      uiState.showProtocolChoice ||
      uiState.showSecondChance ||
      uiState.showVictoryChoice ||
      uiState.showChestCeremony ||
      !!uiState.exploitTutorial ||
      !!uiState.breach ||
      !!uiState.networkRecovery,
  );
  let time = $derived(Math.max(0, Math.floor(uiState.gameTime)));
  const pad = (value: number) => String(value).padStart(2, '0');
  let timerText = $derived(pad(Math.floor(time / 60)) + ':' + pad(time % 60));
  const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 0 });
  const count = (value: number) => (value < 10000 ? value : compact.format(value));
  let boss = $derived(uiState.bossHealth);
  let bossPct = $derived(
    boss.max > 0 ? Math.max(0, Math.min(100, (boss.current / boss.max) * 100)) : 0,
  );
  let combo = $derived(uiState.combo >= 5);

  // Expire announcements independently from their CSS transition. With
  // reduced motion a callout should still remain readable for its full time.
  let message = $state('');
  let previous = untrack(() => uiState.calloutSeq);
  $effect(() => {
    const seq = uiState.calloutSeq;
    if (!uiState.callout) {
      message = '';
      return;
    }
    if (seq === previous) return;
    previous = seq;
    message = uiState.callout;
    const timer = setTimeout(() => (message = ''), 2400);
    return () => clearTimeout(timer);
  });

  function openPause() {
    if (!playing || covered) return;
    playMenuClick();
    haptics.select();
    setGameState('PAUSED');
  }
</script>

<div
  id="hud-overlay"
  class:hidden={!playing}
  class:with-event={boss.active || combo}
  inert={!playing || covered}
>
  {#if playing}
    {#key uiState.damageFlash}
      <div
        class="vignette"
        class:low={uiState.health.current <= uiState.health.max * 0.3}
        class:flash={uiState.damageFlash > 0}
      ></div>
    {/key}
    <div class="hud-top tnum">
      <Vitals />
      <div class="clock">
        <span class="mode" class:special={uiState.isDailyRun || uiState.endlessMode}
          >{uiState.endlessMode
            ? 'Endless'
            : uiState.isDailyRun
              ? 'Daily run'
              : uiState.isMultiplayer
                ? 'Co-op'
                : 'Survival'}</span
        >
        <time class="timer" datetime="PT{time}S" aria-label="Time survived {timerText}"
          >{timerText}</time
        >
      </div>
      <div class="meta">
        <span class="score" title="{uiState.score} points"
          ><span class="stat-name"><Icon name="star" />Score</span><strong
            >{count(uiState.score)}</strong
          ></span
        >
        <span class="kills" title="{uiState.kills} kills"
          ><span class="stat-name"><Icon name="skull" /><span>Kills</span></span><strong
            >{count(uiState.kills)}</strong
          ></span
        >
        <span class="credits" title="{uiState.creditsCollected} credits"
          ><span class="stat-name"><Icon name="coin" /><span>Credits</span></span><strong
            >{count(uiState.creditsCollected)}</strong
          ></span
        >
      </div>
      <button
        class="pause-btn"
        onclick={openPause}
        aria-label={uiState.isMultiplayer ? 'Open run menu' : 'Pause'}
        title="{uiState.isMultiplayer ? 'Run menu' : 'Pause'} ({uiState.usingGamepad
          ? 'Start'
          : 'Esc'})"
      >
        <Icon name="pause" />
      </button>
      {#if boss.active || combo}
        <div class="events">
          {#if boss.active}
            <div
              class="boss"
              role="meter"
              aria-label="Boss health"
              aria-valuemin="0"
              aria-valuemax="100"
              aria-valuenow={Math.ceil(bossPct)}
            >
              <span><Icon name="warn" />Boss</span>
              <div class="boss-bar"><div style:transform="scaleX({bossPct / 100})"></div></div>
              <span>{Math.ceil(bossPct)}%</span>
            </div>
          {/if}
          {#if combo}
            <div class="combo" class:hot={uiState.combo >= 50} class:blazing={uiState.combo >= 100}>
              <strong>×{uiState.combo}</strong> Combo
            </div>
          {/if}
        </div>
      {/if}
    </div>

    {#if uiState.isMultiplayer}
      <div class="party"><TeamStatus /></div>
    {/if}

    {#if uiState.launch && !covered && !uiState.networkRecovery}
      <div class="banner" role="status" aria-label="Waiting for squad">
        <div class="callout launch">
          <strong>{uiState.launch.ready}/{uiState.launch.total} READY</strong>
          <span>Choosing protocols · {uiState.launch.seconds}s</span>
        </div>
      </div>
    {:else if message && !uiState.networkRecovery && !uiState.hazardWarning}
      <div class="banner" role="status">
        {#key uiState.calloutSeq}
          {@const [headline, ...detail] = message.split(' — ')}
          <div class="callout">
            <strong>{headline}</strong>
            {#if detail.length}<span>{detail.join(' — ')}</span>{/if}
          </div>
        {/key}
      </div>
    {/if}
    <BreachPrompt />
  {/if}
</div>

<style>
  /* The inventory is a sibling, so both overlays use the same safe insets
     and slot sizes. No frame-by-frame layout reads in the game loop. */
  :global(.game-ui) {
    --hud-edge: clamp(12px, 1.45vw, 24px);
    --hud-top: calc(var(--safe-top) + var(--hud-edge));
    --hud-left: calc(var(--safe-left) + var(--hud-edge));
    --hud-right: calc(var(--safe-right) + var(--hud-edge));
    --hud-gap: 0.62rem;
    --hud-wing: clamp(276px, 24vw, 328px);
    --hud-vitals: 115px;
    --hud-tools: 63px;
    --hud-loadout: var(--hud-tools);
    --hud-event-space: 0px;
    --hud-surface: linear-gradient(125deg, #111e36f5, #070e20ed);
    --hud-border: 1px solid #95c4ff4d;
    --hud-radius: 0.8rem;
    --hud-shadow: inset 0 1px 0 #fff1, 0 3px 16px #0206174d;
  }
  #hud-overlay {
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: var(--z-hud);
    font: 700 0.85rem/1.1 var(--font-body);
    color: #f1f7ff;
  }
  .vignette {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .vignette.low {
    box-shadow: inset 0 0 10vmin 1vmin #ff13513d;
  }
  .vignette.flash::after {
    content: '';
    position: absolute;
    inset: 0;
    box-shadow: inset 0 0 14vmin 2vmin #f7316380;
    animation: fade-hit 0.36s ease-out forwards;
  }
  @keyframes fade-hit {
    to {
      opacity: 0;
    }
  }
  .hud-top {
    position: absolute;
    top: var(--hud-top);
    left: var(--hud-left);
    right: var(--hud-right);
    display: grid;
    grid-template-columns:
      var(--hud-wing) minmax(0, 1fr) calc(var(--hud-wing) - var(--hud-tools) - var(--hud-gap))
      var(--hud-tools);
    grid-template-rows: var(--hud-tools) auto;
    gap: var(--hud-gap);
    align-items: start;
  }
  .hud-top :global(.vitals) {
    grid-row: 1 / 3;
  }
  .clock,
  .meta,
  .pause-btn,
  .boss,
  .combo {
    background: var(--hud-surface);
    border: var(--hud-border);
    border-radius: var(--hud-radius);
    box-shadow: var(--hud-shadow);
    box-sizing: border-box;
    display: flex;
    justify-content: center;
    align-items: center;
    height: var(--hud-tools);
    min-width: 0;
  }
  .clock {
    justify-self: center;
    flex-direction: column;
    gap: 0.15rem;
    padding-inline: 1.55rem;
    background: linear-gradient(180deg, #101b33f4, #080e1ff7);
    border-bottom-color: #4fddff8f;
  }
  .mode,
  .stat-name,
  .combo,
  .boss {
    font: 800 0.68rem/1.15 var(--font-body);
    letter-spacing: 0.065em;
    text-transform: uppercase;
  }
  .mode {
    color: #91dfff;
    letter-spacing: 0.19em;
    font-size: 0.64rem;
  }
  .special {
    color: #ffdc70;
  }
  .timer {
    font: 800 clamp(1.85rem, 2.45vw, 2.25rem)/1.05 var(--font-mono);
    letter-spacing: 0.025em;
    color: #f7fcff;
  }
  .meta {
    justify-content: space-around;
    gap: 0.3rem;
    padding-inline: 0.55rem;
  }
  .meta > span {
    display: flex;
    min-width: 0;
    flex-direction: column;
    align-items: center;
    gap: 0.23rem;
  }
  .stat-name {
    color: #c3d2e7;
    display: flex;
    align-items: center;
    gap: 0.26em;
  }
  .stat-name :global(svg) {
    font-size: 1.35em;
  }
  .score :global(svg) {
    color: #63ddff;
  }
  .kills :global(svg) {
    color: #ff92b5;
  }
  .credits :global(svg),
  .credits strong {
    color: #ffda70;
  }
  .meta strong {
    font: 750 1.12rem/1.1 var(--font-mono);
    font-variant-numeric: tabular-nums;
  }
  .pause-btn {
    width: 100%;
    color: #eff8ff;
    font-size: 1.45rem;
    cursor: pointer;
    pointer-events: auto;
    touch-action: manipulation;
    transition:
      background 0.14s,
      border-color 0.14s;
  }
  .pause-btn:hover,
  .pause-btn:focus-visible {
    background: #173c57;
    border-color: var(--color-primary);
  }
  .pause-btn:active {
    transform: scale(0.94);
  }

  .party {
    position: absolute;
    top: calc(var(--hud-top) + var(--hud-vitals) + var(--hud-gap));
    left: var(--hud-left);
    width: var(--hud-wing);
  }
  .with-event .party {
    margin-top: var(--hud-event-space);
  }
  .events {
    grid-column: 2;
    width: 100%;
    display: flex;
    gap: var(--hud-gap);
    align-items: center;
    justify-content: center;
  }
  .boss,
  .combo {
    height: 2.15rem;
    padding-inline: 0.8rem;
    gap: 0.5rem;
    border-radius: 0.6rem;
    font-size: 0.76rem;
  }
  .boss {
    flex: 1;
    max-width: 21rem;
    color: #ff8daa;
    border-color: #ff498569;
  }
  .boss span {
    display: flex;
    align-items: center;
    gap: 0.3rem;
  }
  .boss :global(svg) {
    font-size: 1.4em;
  }
  .boss-bar {
    height: 0.46rem;
    background: #44283f;
    border-radius: 1rem;
    overflow: hidden;
    flex: 1;
  }
  .boss-bar div {
    height: 100%;
    background: linear-gradient(90deg, #f1366f, #ff89a5);
    transform-origin: left;
    transition: transform 0.15s ease-out;
  }
  .combo {
    color: #dbe6ff;
    white-space: nowrap;
    flex: none;
  }
  .combo strong {
    font: 800 1.12rem/1 var(--font-mono);
    color: #59e3ff;
  }
  .hot strong {
    color: #ffdd6a;
  }
  .blazing strong {
    color: #ff8fab;
  }
  .banner {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    top: max(calc(var(--hud-top) + var(--hud-vitals) + var(--hud-gap)), 18dvh);
    width: min(35vw, 29rem);
    display: flex;
    justify-content: center;
    text-align: center;
    overflow-wrap: anywhere;
  }
  .callout {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    font: 700 0.86rem/1.25 var(--font-body);
    letter-spacing: 0.075em;
    text-shadow:
      0 2px 3px #020714,
      0 0 10px #020714;
    padding: 0.42rem 1rem;
    background: linear-gradient(90deg, transparent, #050a1bbb 14% 86%, transparent);
    animation: announce 2.4s ease-out both;
  }
  .callout.launch {
    animation: none;
    letter-spacing: 0.025em;
    font-variant-numeric: tabular-nums;
    color: #f3faff;
  }
  .callout strong {
    font: 800 clamp(1rem, 1.6vw, 1.6rem)/1.15 var(--font-heading);
    color: #8eeaff;
  }
  @keyframes announce {
    0% {
      opacity: 0;
      transform: translateY(-6px);
    }
    9%,
    80% {
      opacity: 1;
      transform: none;
    }
    100% {
      opacity: 0;
    }
  }
  @media (max-width: 1000px), (max-height: 595px) {
    :global(.game-ui) {
      --hud-edge: 10px;
      --hud-gap: 7px;
      --hud-wing: 229px;
      --hud-tools: 52px;
      --hud-vitals: 96px;
      --hud-radius: 0.65rem;
    }
    .clock {
      padding-inline: 0.88rem;
    }
    .timer {
      font-size: 1.72rem;
    }
    .meta {
      padding-inline: 0.3rem;
    }
    .meta strong {
      font-size: 0.95rem;
    }
    .stat-name {
      font-size: 0.6rem;
    }
    .stat-name :global(svg) {
      display: none;
    }
    .boss,
    .combo {
      font-size: 0.67rem;
      height: 1.82rem;
      padding-inline: 0.5rem;
      gap: 0.4rem;
    }
    .combo strong {
      font-size: 0.95rem;
    }
  }
  @media (max-width: 760px), (max-height: 465px) {
    :global(.game-ui) {
      --hud-edge: 7px;
      --hud-gap: 5px;
      --hud-wing: clamp(175px, 27.5vw, 220px);
      --hud-tools: 44px;
      --hud-vitals: 81px;
      --hud-radius: 0.53rem;
    }
    .meta {
      gap: 0.12rem;
      padding-inline: 0.2rem;
    }
    .meta strong {
      font-size: 0.79rem;
    }
    .mode {
      display: none;
    }
    .mode.special {
      display: block;
      font-size: 0.54rem;
    }
    .timer {
      font-size: 1.42rem;
    }
    .pause-btn {
      font-size: 1.1rem;
    }
    .events {
      gap: 0.25rem;
    }
    .boss,
    .combo {
      padding-inline: 0.4rem;
      gap: 0.35rem;
      font-size: 0.61rem;
      height: 1.62rem;
    }
    .boss :global(svg) {
      display: none;
    }
    .combo strong {
      font-size: 0.79rem;
    }
    .banner {
      width: 31vw;
    }
    .callout {
      font-size: 0.72rem;
      padding: 0.35rem;
    }
    .callout strong {
      font-size: 0.85rem;
    }
  }
  @media (max-width: 690px) {
    .stat-name :global(svg) {
      display: block;
      font-size: 0.9rem;
    }
    .stat-name {
      font-size: 0;
    }
  }
  @media (max-width: 540px) {
    :global(.game-ui) {
      --hud-wing: calc((100vw - var(--hud-left) - var(--hud-right) - var(--hud-gap)) / 2);
      --hud-loadout: var(--hud-vitals);
      --hud-event-space: 31px;
    }
    .hud-top {
      grid-template-columns: var(--hud-wing) minmax(0, 1fr) var(--hud-tools);
      grid-template-rows:
        var(--hud-tools) calc(var(--hud-vitals) - var(--hud-tools) - var(--hud-gap))
        auto;
    }
    .clock {
      width: 100%;
      padding: 0;
    }
    .meta {
      grid-row: 2;
      grid-column: 2/-1;
      height: 100%;
    }
    .meta > span {
      flex-direction: row;
      gap: 0.2rem;
    }
    .events {
      grid-column: 1/-1;
      grid-row: 3;
    }
    .banner {
      width: min(94vw, 24rem);
      top: calc(var(--hud-top) + var(--hud-vitals) + 8.45rem);
    }
    .with-event .banner {
      margin-top: var(--hud-event-space);
    }
    .party ~ .banner {
      top: calc(var(--hud-top) + var(--hud-vitals) + 9.8rem);
    }
  }
  @media (max-width: 540px) and (max-height: 700px) {
    .banner,
    .party ~ .banner {
      left: auto;
      right: var(--hud-right);
      width: calc(var(--hud-wing) - 0.65rem);
      transform: none;
      top: calc(var(--hud-top) + var(--hud-vitals) + 8.45rem);
    }
    .callout strong {
      font-size: 0.72rem;
    }
  }
  @media (max-height: 465px) and (min-width: 541px) {
    .hud-top:has(.boss) .events {
      flex-direction: column;
    }
    .boss {
      flex: none;
      width: 100%;
    }
    .banner {
      top: calc(var(--hud-top) + var(--hud-vitals) + 1.95rem);
    }
  }
  @media (max-height: 360px) and (min-width: 541px) {
    .hud-top:has(.boss) .events {
      flex-direction: row;
    }
    .boss {
      flex: 1;
      width: auto;
    }
    .combo,
    .boss {
      padding-inline: 0.28rem;
    }
    .banner {
      top: calc(var(--hud-top) + var(--hud-vitals));
      width: 33vw;
    }
    .callout strong {
      font-size: 0.76rem;
    }
  }
  @media (max-height: 465px) and (min-width: 541px) {
    #hud-overlay:not(.with-event) .banner {
      top: calc(var(--hud-top) + var(--hud-tools) + var(--hud-gap));
      width: min(32vw, calc(100vw - 2 * var(--hud-wing) - 2 * var(--hud-edge) - 8px));
    }
    .callout strong {
      font-size: 0.72rem;
    }
  }
  :global(html[data-reduce-motion]) .callout,
  :global(html[data-reduce-motion]) .vignette.flash::after {
    animation: none;
  }
  :global(html[data-reduce-flashes]) .vignette.flash::after,
  :global(html[data-reduce-motion]) .vignette.flash::after {
    display: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .callout,
    .vignette.flash::after {
      animation: none;
    }
    .vignette.flash::after {
      display: none;
    }
  }
</style>
