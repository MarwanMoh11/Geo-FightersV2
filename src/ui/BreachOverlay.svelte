<script lang="ts">
  import { onMount } from 'svelte';
  import { uiState, saveLocal } from '../core/UIState.svelte.ts';
  import { readLocal } from '../core/storage';
  import { resolveBreach } from '../systems/BreachSystem';
  import { playMenuClick } from '../core/audio';
  import { haptics } from '../core/haptics';
  import GridRunner from './breach/GridRunner.svelte';
  import CrackTimer from './breach/CrackTimer.svelte';
  import CodeCascade from './breach/CodeCascade.svelte';
  import CircuitRoute from './breach/CircuitRoute.svelte';
  import TutorialDemo from './breach/TutorialDemo.svelte';
  import Icon from './Icon.svelte';

  const breach = uiState.breach!;
  let panel: HTMLElement;
  const touch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const kind = breach.kind;
  const sec = breach.security;
  const isCypher = uiState.selectedCharacter === 'cypher';
  const isByte = uiState.selectedCharacter === 'byte';

  // --- GAME PICK ---
  type GameId = 'runner' | 'crack' | 'cascade' | 'route';
  interface GamePlan {
    game: GameId;
    variant: string;
  }
  function pickGame(): GamePlan {
    switch (kind) {
      case 'depot':
        return { game: 'cascade', variant: 'plain' };
      case 'armory':
        return { game: 'crack', variant: 'plain' };
      case 'bank':
        return { game: 'runner', variant: 'chase' };
      case 'substation':
        return { game: 'route', variant: 'plain' };
      case 'stashden':
        return Math.random() < 0.5
          ? { game: 'runner', variant: 'fog' }
          : { game: 'crack', variant: 'decoy' };
      case 'relay':
        return Math.random() < 0.5
          ? { game: 'cascade', variant: 'shuffle' }
          : { game: 'route', variant: 'corrupt' };
      default:
        return { game: 'runner', variant: 'chase' };
    }
  }
  const plan = pickGame();

  const GAME_NAMES: Record<GameId, string> = {
    runner: 'GRID RUNNER',
    crack: 'CRACK TIMER',
    cascade: 'CODE CASCADE',
    route: 'CIRCUIT ROUTE',
  };
  const pad = $derived(uiState.usingGamepad);
  const PAD_HINTS: Record<GameId, string> = {
    runner: 'Use the left stick or D-pad to reach the green exit.',
    crack: 'Press A in the lit arc. Avoid red.',
    cascade: 'Move with the D-pad. Press A to select.',
    route: 'Choose a tile with the D-pad. Press A to rotate.',
  };
  const GAME_HINTS: Record<GameId, string> = {
    runner: touch
      ? 'Swipe or use the pad to reach the green exit.'
      : 'Use WASD or arrows to reach the green exit.',
    crack: touch ? 'Tap in the lit arc. Avoid red.' : 'Press Space in the lit arc. Avoid red.',
    cascade: touch ? 'Repeat the symbols in order.' : 'Arrow keys move. Enter selects a symbol.',
    route: touch
      ? 'Rotate the tiles to connect both sides.'
      : 'Arrow keys move. Enter rotates a tile.',
  };
  const GAME_RULES = $derived<Record<GameId, { goal: string; warn: string }>>({
    runner: {
      goal: pad
        ? PAD_HINTS.runner
        : touch
          ? 'Swipe to reach the green exit.'
          : 'Reach the green exit with WASD or arrows.',
      warn: 'Avoid the red guards. A collision ends the hack.',
    },
    crack: {
      goal: pad
        ? 'Press A when the needle enters the lit arc.'
        : touch
          ? 'Tap as the needle enters the lit arc.'
          : 'Press Space when the needle enters the lit arc.',
      warn: 'Avoid the red arc. Misses cost time.',
    },
    cascade: {
      goal: 'Watch the symbols, then repeat them in order.',
      warn: pad
        ? PAD_HINTS.cascade
        : touch
          ? 'A wrong tap replays the sequence and costs time.'
          : 'Move with the arrows and press Enter to select.',
    },
    route: {
      goal: 'Connect the power source on the left to the target on the right.',
      warn: pad
        ? PAD_HINTS.route
        : touch
          ? 'Tap any tile to rotate it clockwise.'
          : 'Use the arrows to select a tile and Enter to rotate it.',
    },
  });

  const RULES_KEY = `geo_breach_rules_${plan.game}`;
  const rulesSeen = readLocal(RULES_KEY) === '1';

  /* First time with this game, the demo is followed by live coaching on the
     real board — pulsing the exact thing to act on — because a demo teaches
     the shape of the action and the board teaches where it lives. */
  const coach = !rulesSeen;

  function dismissRules(): void {
    playMenuClick();
    haptics.select();
    saveLocal(RULES_KEY, '1');
    panel.focus({ preventScroll: true });
    phase = 'intro';
  }

  // --- TIME BUDGET ---
  const RUNNER_TIME: Record<string, number> = {
    depot: 22,
    armory: 26,
    bank: 21,
    relay: 23,
    substation: 14,
    stashden: 24,
  };
  const GAME_TIME: Record<GameId, number> = {
    runner: RUNNER_TIME[kind] ?? 22,
    crack: 20,
    cascade: 26,
    route: 34,
  };
  const timeLimit =
    GAME_TIME[plan.game] *
    (sec === 0 ? 1.5 : sec === 2 ? 0.85 : sec === 3 ? 0.72 : 1) *
    (breach.overclock ? 0.7 : 1) *
    (isCypher ? 1.25 : 1); // CYPHER: born in the grid

  let timeLeft = $state(timeLimit);
  // 'rules' holds the clock at zero elapsed until the player says go.
  let phase = $state<'rules' | 'intro' | 'run' | 'done'>(rulesSeen ? 'intro' : 'rules');
  let resolveTimer: ReturnType<typeof setTimeout> | undefined;
  let resultText = $state('');
  let resultClass = $state('');
  let flashMsg = $state('');
  let flashTimer: ReturnType<typeof setTimeout> | undefined;

  function flash(msg: string): void {
    flashMsg = msg;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => (flashMsg = ''), 1400);
  }

  function penalty(seconds: number): void {
    timeLeft = Math.max(0.01, timeLeft - seconds);
  }

  function finish(outcome: 'win' | 'fail' | 'abort'): void {
    if (phase === 'done') return;
    phase = 'done';
    if (outcome === 'win') {
      resultText = 'ACCESS GRANTED';
      resultClass = 'win';
    } else if (outcome === 'fail') {
      resultText = 'TRACE DETECTED';
      resultClass = 'fail';
    } else {
      resultText = 'EJECTED';
      resultClass = 'fail';
    }
    resolveTimer = setTimeout(
      () => {
        if (uiState.breach === breach) resolveBreach(outcome);
      },
      outcome === 'win' ? 550 : 650,
    );
  }

  const win = () => finish('win');
  const fail = () => finish('fail');

  function onKeyDown(e: KeyboardEvent): void {
    if (
      e.defaultPrevented ||
      e.isComposing ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      uiState.networkRecovery
    )
      return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) finish('abort');
      return;
    }
    if (e.key === 'Tab') {
      const choices = panel.querySelectorAll<HTMLButtonElement>('button:enabled:not([inert] *)');
      const first = choices[0],
        last = choices[choices.length - 1];
      if (!first) {
        e.preventDefault();
        return;
      }
      if (!panel.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (
        e.shiftKey &&
        (document.activeElement === first || document.activeElement === panel)
      ) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
      return;
    }
    if (e.repeat && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      return;
    }
    if (phase === 'rules' && (e.key === 'Enter' || e.key === ' ') && e.target === panel) {
      e.preventDefault();
      dismissRules();
      return;
    }
    if (phase !== 'run' || (plan.game !== 'route' && plan.game !== 'cascade')) return;
    const cols = plan.game === 'route' ? (sec >= 2 ? 6 : 5) : 3;
    const moves: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -cols,
      ArrowDown: cols,
    };
    if (!(e.key in moves) && !((e.key === 'Enter' || e.key === ' ') && e.target === panel)) return;
    const buttons = Array.from(
      panel.querySelectorAll<HTMLButtonElement>('.b-stage button:enabled'),
    );
    if (!buttons.length) return;
    e.preventDefault();
    const index = buttons.findIndex((button) => button === document.activeElement);
    const next = index < 0 ? 0 : (index + moves[e.key] + buttons.length) % buttons.length;
    buttons[next].focus({ preventScroll: true });
    if (index < 0 && (e.key === 'Enter' || e.key === ' ')) buttons[next].click();
  }

  $effect(() => {
    if (phase !== 'intro') return;
    const t = setTimeout(() => {
      if (phase === 'intro') phase = 'run';
    }, 460);
    return () => clearTimeout(t);
  });

  onMount(() => {
    panel.focus({ preventScroll: true });
    window.addEventListener('keydown', onKeyDown, true);

    let last = performance.now();
    let raf = requestAnimationFrame(function loop(now: number) {
      raf = requestAnimationFrame(loop);
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      if (phase !== 'run') return;
      timeLeft -= dt;
      if (timeLeft <= 0) {
        timeLeft = 0;
        finish('fail');
      }
    });

    return () => {
      clearTimeout(flashTimer);
      clearTimeout(resolveTimer);
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  });
</script>

<div class="breach-backdrop">
  <div
    class="breach-panel"
    bind:this={panel}
    class:runner={plan.game === 'runner'}
    role="dialog"
    aria-modal="true"
    aria-label={GAME_NAMES[plan.game]}
    tabindex="-1"
    style:--bcolor={breach.color}
  >
    <header>
      <div class="b-title">
        <div class="b-name"><Icon name="unlock" />{breach.name}</div>
        <h2>{GAME_NAMES[plan.game]}</h2>
      </div>
      <div class="limits">
        <span>Security {sec}/3</span>
        {#if breach.overclock}<b>Overclock</b>{/if}
      </div>
      <div class="timer" class:urgent={timeLeft / timeLimit < 0.3}>
        <div role="timer"><Icon name="timer" />{Math.ceil(timeLeft)}s</div>
        <div class="track">
          <i style:transform="scaleX({Math.max(0, timeLeft / timeLimit)})"></i>
        </div>
      </div>
      {#if uiState.isMultiplayer}
        {@const shield = Math.max(0, Math.min(1, uiState.breachShield))}
        <div class="b-shield" class:urgent={shield < 0.35}>
          <div><Icon name="shield" />Shield {Math.ceil(shield * 100)}%</div>
          <div class="track"><i style:transform="scaleX({shield})"></i></div>
        </div>
      {/if}
      <button
        class="b-quit"
        disabled={phase === 'done'}
        onclick={() => finish('abort')}
        aria-label="Eject from breach"
      >
        Eject {#if pad || !touch}<kbd>{pad ? 'B' : 'Esc'}</kbd>{/if}
      </button>
    </header>

    {#if phase === 'rules'}
      {@const r = GAME_RULES[plan.game]}
      <div class="b-rules">
        <div class="demo"><TutorialDemo game={plan.game} /></div>
        <div class="instructions">
          <h3>{r.goal}</h3>
          <p>{r.warn}</p>
          <button class="b-rules-go" onclick={dismissRules}
            >Start breach {#if pad}<kbd aria-hidden="true">A</kbd>{:else}<Icon
                name="arrow"
              />{/if}</button
          >
        </div>
      </div>
    {:else}
      <div class="b-stage" inert={phase !== 'run'}>
        {#if plan.game === 'runner'}
          <GridRunner
            {sec}
            {coach}
            overclock={breach.overclock}
            mercy={isByte}
            running={phase === 'run'}
            variant={plan.variant === 'fog' ? 'fog' : 'chase'}
            {win}
            {fail}
            {flash}
          />
        {:else if plan.game === 'crack'}
          <CrackTimer
            {sec}
            {coach}
            overclock={breach.overclock}
            mercy={isByte}
            running={phase === 'run'}
            decoys={plan.variant === 'decoy'}
            {win}
            {flash}
            {penalty}
          />
        {:else if plan.game === 'cascade'}
          <CodeCascade
            {sec}
            {coach}
            overclock={breach.overclock}
            mercy={isByte}
            running={phase === 'run'}
            shuffle={plan.variant === 'shuffle'}
            {win}
            {flash}
            {penalty}
          />
        {:else}
          <CircuitRoute
            {sec}
            {coach}
            overclock={breach.overclock}
            mercy={isByte}
            running={phase === 'run'}
            corrupt={plan.variant === 'corrupt'}
            {win}
            {flash}
          />
        {/if}

        {#if phase === 'intro'}
          <div class="b-splash">Connecting…</div>
        {:else if phase === 'done'}
          <div class="b-splash {resultClass}">{resultText}</div>
        {/if}
      </div>
    {/if}

    <footer role="status" class:notice={!!flashMsg}>
      {#if phase === 'rules'}
        {uiState.isMultiplayer
          ? 'Your squad must keep enemies away from the door.'
          : 'Beat the hack to enter a dive and earn loot.'}
      {:else if phase === 'done'}
        {resultClass === 'win' ? 'Entering dive…' : 'Returning to the arena…'}
      {:else}
        {flashMsg || (pad ? PAD_HINTS : GAME_HINTS)[plan.game]}
      {/if}
    </footer>
  </div>
</div>

<style>
  .breach-backdrop {
    position: fixed;
    inset: 0;
    z-index: var(--z-modal);
    --pad: clamp(12px, 2vw, 22px);
    --room: calc(100dvh - var(--safe-top) - var(--safe-bottom) - var(--pad) * 2);
    padding: calc(var(--safe-top) + var(--pad)) calc(var(--safe-right) + var(--pad))
      calc(var(--safe-bottom) + var(--pad)) calc(var(--safe-left) + var(--pad));
    display: flex;
    flex-direction: column;
    overflow: auto;
    overscroll-behavior: contain;
    pointer-events: auto;
    background: #030818dc;
    backdrop-filter: blur(7px);
    -webkit-backdrop-filter: blur(7px);
  }
  .breach-panel {
    margin: auto;
    flex: none;
    outline: none;
    display: grid;
    width: min(100%, 580px);
    padding: 18px;
    gap: 15px;
    border-radius: 20px;
    border: 1px solid color-mix(in srgb, var(--bcolor) 48%, #16304b);
    background:
      radial-gradient(
        ellipse at 0% 0%,
        color-mix(in srgb, var(--bcolor) 9%, transparent),
        transparent 55%
      ),
      linear-gradient(150deg, #101f39, #070e22);
    color: #eff7ff;
    box-shadow: 0 18px 80px #0008;
  }
  header {
    display: grid;
    gap: 8px 14px;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: center;
    grid-template-areas: 'title timer quit' 'limits shield quit';
  }
  .b-title {
    grid-area: title;
  }
  .b-name,
  .limits,
  .timer > div:first-child,
  .b-shield > div:first-child,
  .b-quit,
  .b-rules-go {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .b-name,
  .limits,
  .b-shield,
  kbd {
    font: 750 12px/1.2 var(--font-mono);
  }
  .b-name {
    color: var(--bcolor);
    text-transform: uppercase;
    letter-spacing: 0.045em;
  }
  .b-name :global(svg),
  .b-shield :global(svg) {
    width: 15px;
    height: 15px;
    flex: none;
  }
  h2,
  h3,
  p {
    margin: 0;
  }
  h2 {
    margin-top: 5px;
    font: 850 21px/1.17 var(--font-heading);
  }
  .limits {
    grid-area: limits;
    color: #bbcde4;
  }
  .limits b {
    color: #ffca6e;
  }
  .timer,
  .b-shield {
    --ink: var(--bcolor);
    color: var(--ink);
    grid-area: timer;
    display: grid;
    gap: 5px;
    min-width: 104px;
  }
  .timer {
    font: 900 23px/1 var(--font-mono);
  }
  .timer :global(svg),
  .b-rules-go :global(svg) {
    width: 18px;
    height: 18px;
  }
  .b-shield {
    --ink: #6af4dd;
    grid-area: shield;
  }
  .urgent {
    --ink: #ff7392;
  }
  .track {
    height: 5px;
    background: #2e405d;
    border-radius: 2px;
    overflow: hidden;
  }
  .track i {
    display: block;
    height: 100%;
    width: 100%;
    transform-origin: left;
    background: var(--ink);
  }
  button {
    min-height: 46px;
    cursor: pointer;
    touch-action: manipulation;
    border-radius: 11px;
    font: 800 14px/1 var(--font-body);
    justify-content: center;
  }
  .b-quit {
    grid-area: quit;
    color: #ffabbf;
    background: #42193188;
    border: 1px solid #873b5b;
    padding: 10px 13px;
  }
  .b-quit:disabled {
    opacity: 0.55;
    cursor: default;
  }
  kbd {
    font-size: 11px;
    border: 1px solid #915369;
    padding: 3px;
    border-radius: 4px;
  }
  .breach-panel :global(button:focus-visible) {
    outline: 2px solid white;
    outline-offset: 2px;
  }
  button:active {
    filter: brightness(0.82);
  }
  .b-rules,
  .b-stage {
    position: relative;
    min-width: 0;
    min-height: 0;
    background: radial-gradient(ellipse at center, #1023437a, transparent 80%), #040d20;
    border: 1px solid #253955;
    border-radius: 13px;
  }
  .b-rules {
    display: grid;
    grid-template-columns: 38% 1fr;
    gap: 16px;
    align-items: center;
    padding: 22px;
  }
  .b-rules .demo {
    min-width: 0;
  }
  .instructions {
    display: grid;
    gap: 13px;
  }
  h3 {
    font: 810 19px/1.28 var(--font-body);
    text-wrap: balance;
  }
  p,
  footer {
    font: 560 14px/1.4 var(--font-body);
    color: #c3d4eb;
  }
  .b-rules-go {
    background: var(--bcolor);
    color: #061326;
    border: 0;
  }
  .b-stage {
    container-type: size;
    display: grid;
    place-items: center;
    height: clamp(256px, calc(var(--room) - 188px), 365px);
  }
  .b-stage :global(.cc-wrap),
  .b-stage :global(.ct-wrap),
  .b-stage :global(.cr-wrap) {
    background: transparent;
    width: 100%;
    height: 100%;
    min-height: 0;
    aspect-ratio: auto;
  }
  .b-stage :global(.cc-wrap) {
    gap: clamp(4px, 3cqh, 14px);
    padding: 5px;
  }
  .b-stage :global(.cc-status) {
    font-size: clamp(11px, 4cqh, 14px);
    letter-spacing: 0.07em;
  }
  .b-stage :global(.cc-pads .pad) {
    width: min(78px, calc((100cqh - 91px) / 3));
  }
  .b-stage :global(.cr-board) {
    --t: min(58px, calc((100cqw - 68px) / 6), calc((100cqh - 29px) / 5));
  }
  .b-stage :global(.ct-wrap) {
    overflow: hidden;
  }
  .b-stage :global(.dial) {
    height: min(78cqh, 78cqw);
    max-width: none;
  }
  .b-stage :global(.gr-wrap) {
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
  }
  .b-stage :global(.gr-grid) {
    width: min(100%, 144cqh);
    height: auto;
  }
  .b-stage :global(.gr-wrap:has(.dpad) .gr-grid) {
    width: min(100%, calc((100cqh - 176px) * 1.444));
  }
  .b-stage :global(.dp) {
    width: clamp(44px, 12cqh, 56px);
    height: clamp(44px, 12cqh, 56px);
  }
  .b-splash {
    position: absolute;
    z-index: 2;
    inset: 0;
    display: grid;
    place-items: center;
    background: #040d20e6;
    border-radius: inherit;
    color: var(--bcolor);
    font: 850 clamp(16px, 4vw, 24px)/1.2 var(--font-heading);
  }
  .b-splash.win {
    color: #7bffd4;
  }
  .b-splash.fail {
    color: #ff97ae;
  }
  footer {
    text-align: center;
    text-wrap: balance;
  }
  footer.notice {
    color: var(--bcolor);
    font-weight: 800;
  }
  @media (max-width: 540px) and (orientation: portrait) {
    .breach-panel {
      padding: 12px;
      gap: 11px;
      border-radius: 16px;
    }
    header {
      grid-template-areas: 'title quit' 'limits quit' 'timer shield';
      grid-template-columns: 1fr auto;
      gap: 7px;
      font-size: 12px;
    }
    .b-name,
    .limits,
    .b-shield {
      font-size: 11px;
    }
    h2 {
      font-size: 16px;
    }
    .b-quit {
      justify-self: end;
      font-size: 13px;
      padding-inline: 10px;
    }
    .timer,
    .b-shield {
      gap: 4px;
      min-width: 0;
      align-self: end;
    }
    .timer {
      font-size: 17px;
    }
    .b-shield {
      min-width: 102px;
    }
    .b-rules {
      grid-template-columns: 1fr;
      gap: 12px;
      padding: 15px;
    }
    .demo {
      width: min(100%, 18vh);
      margin: auto;
    }
    .instructions {
      gap: 10px;
      text-align: center;
    }
    h3 {
      font-size: 17px;
    }
    footer,
    p {
      font-size: 13px;
    }
    .runner .b-stage {
      height: clamp(314px, calc(var(--room) - 175px), 490px);
    }
    .b-stage :global(.cc-pads .pad) {
      width: min(75px, calc((100cqh - 91px) / 3));
    }
    .b-stage :global(.cr-board) {
      --t: min(52px, calc((100cqw - 56px) / 6));
    }
  }
  @media (orientation: landscape) and (max-height: 560px) {
    .breach-backdrop {
      --pad: 8px;
    }
    .breach-panel {
      width: min(100%, 790px);
      height: min(100%, 424px);
      grid-template-columns: clamp(140px, 23vw, 190px) minmax(0, 1fr);
      grid-template-rows: auto 1fr;
      gap: 10px 13px;
      padding: 12px;
      border-radius: 16px;
    }
    header {
      grid-column: 1;
      grid-row: 1;
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: 8px;
    }
    .b-name,
    .limits,
    .b-shield {
      font-size: 11px;
      letter-spacing: 0;
    }
    .limits {
      flex-wrap: wrap;
      gap: 4px 8px;
    }
    h2 {
      font-size: 16px;
      line-height: 1.2;
      text-wrap: balance;
    }
    .timer {
      font-size: 19px;
    }
    .b-quit {
      position: absolute;
      bottom: 12px;
      left: 12px;
      width: clamp(140px, 23vw, 190px);
      min-height: 44px;
    }
    .breach-panel {
      position: relative;
    }
    .b-stage,
    .b-rules {
      grid-column: 2;
      grid-row: 1/3;
      height: 100%;
    }
    .b-rules {
      padding: 14px;
      grid-template-columns: 34% 1fr;
      gap: 12px;
    }
    h3 {
      font-size: 16px;
      line-height: 1.25;
    }
    p {
      font-size: 13px;
    }
    .b-rules-go {
      font-size: 13px;
    }
    .b-stage :global(.gr-wrap) {
      flex-direction: row;
      gap: 10px;
    }
    .b-stage :global(.gr-grid) {
      flex: 0 1 auto;
      max-height: none;
      width: min(100%, 144cqh);
    }
    .b-stage :global(.gr-wrap:has(.dpad) .gr-grid) {
      width: min(calc(100cqw - 162px), 144cqh);
    }
    .b-stage :global(.dp) {
      width: 45px;
      height: 45px;
    }
    .b-stage :global(.dpad) {
      gap: 5px;
    }
    footer {
      grid-column: 1;
      grid-row: 2;
      text-align: left;
      align-self: start;
      font-size: 12px;
      line-height: 1.25;
      padding-bottom: 49px;
    }
  }
  @media (max-height: 350px) and (orientation: landscape) {
    header {
      gap: 6px;
    }
    h2 {
      font-size: 15px;
    }
    .b-name,
    .limits,
    .b-shield {
      font-size: 10px;
    }
    .b-stage :global(.cc-wrap) {
      gap: 6px;
    }
    .b-stage :global(.cc-pads .pad) {
      width: clamp(44px, calc((100cqh - 84px) / 3), 64px);
    }
  }
  @media (prefers-reduced-motion: no-preference) {
    .breach-panel {
      animation: connect 0.16s ease-out;
    }
  }
  @keyframes connect {
    from {
      opacity: 0.3;
      transform: translateY(4px);
    }
  }
</style>
