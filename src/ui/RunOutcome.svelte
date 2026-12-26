<script lang="ts">
  import { untrack } from 'svelte';
  import { uiState } from '../core/UIState.svelte';
  import { ARENAS } from '../core/LevelData';
  import { areFlashesReduced, isMotionReduced } from '../core/SettingsManager';
  import { LEVEL_DURATION } from '../systems/ChestSystem';
  import VictoryEmblem from './VictoryEmblem.svelte';
  import GameOverModal from './modals/GameOverModal.svelte';
  import VictoryChoiceModal from './modals/VictoryChoiceModal.svelte';

  // The host has already settled the party. Only the presentation waits.
  // Solo celebrates at the choice, never again on extraction or in Endless.
  let celebrating = $state(
    untrack(
      () =>
        (uiState.showVictoryChoice || (uiState.isMultiplayer && uiState.isVictory)) &&
        !isMotionReduced() &&
        !areFlashesReduced(),
    ),
  );
  let skip = $state<HTMLButtonElement>();
  const pad = (value: number) => String(Math.floor(value)).padStart(2, '0');
  const time = $derived(pad(uiState.gameTime / 60) + ':' + pad(uiState.gameTime % 60));
  const outcome = $derived(uiState.gameTime >= LEVEL_DURATION ? 'Arena secured' : 'Boss destroyed');

  function finish() {
    celebrating = false;
  }

  function key(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (!['Escape', 'Enter', ' ', 'Tab'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Tab') skip?.focus({ preventScroll: true });
    else if (!event.repeat) finish();
  }

  $effect(() => {
    if (!celebrating || !skip) return;
    skip.focus({ preventScroll: true });
    window.addEventListener('keydown', key, true);
    const timer = setTimeout(finish, 1950);
    return () => {
      window.removeEventListener('keydown', key, true);
      clearTimeout(timer);
    };
  });
</script>

{#if celebrating}
  <button
    bind:this={skip}
    type="button"
    class="victory-reveal"
    aria-label="Victory. {outcome}. Skip celebration"
    onclick={finish}
  >
    <span class="medal" aria-hidden="true"><VictoryEmblem /></span>
    <span class="result">{outcome}</span>
    <strong>Victory</strong>
    <span class="detail">{ARENAS[uiState.arenaId].name} <i></i> {time}</span>
    <span class="skip">Skip <span aria-hidden="true">››</span></span>
  </button>
{:else}
  <VictoryChoiceModal />
  <GameOverModal />
{/if}

<style>
  .victory-reveal {
    position: absolute;
    inset: 0;
    z-index: var(--z-modal);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    isolation: isolate;
    width: 100%;
    height: 100%;
    padding: 0;
    border: 0;
    overflow: hidden;
    background: radial-gradient(ellipse, #071729ed 18%, #050e22dc 50%, #020510a6);
    color: white;
    pointer-events: auto;
    cursor: pointer;
    text-transform: uppercase;
    animation: settle 220ms ease-out both;
  }
  .victory-reveal:focus-visible {
    outline: none;
  }
  .skip {
    position: absolute;
    right: max(1.25rem, env(safe-area-inset-right));
    bottom: max(1rem, env(safe-area-inset-bottom));
    font: 600 0.8rem/1.3 var(--font-body);
    letter-spacing: 0.025em;
    text-transform: none;
    color: #d2e6ef;
    padding: 0.3rem 0.65rem;
    border-radius: 0.4rem;
    background: #080e1baa;
    animation: settle 200ms 240ms both;
  }
  .victory-reveal:focus-visible .skip {
    outline: 2px solid #6dffcf;
    outline-offset: 1px;
  }
  .medal {
    width: min(47vw, 38dvh, 340px);
    aspect-ratio: 1;
    flex-shrink: 0;
    margin-bottom: min(2dvh, 1rem);
  }
  .result,
  .detail {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 1em;
    font: 700 clamp(0.76rem, 2.1vmin, 1.28rem)/1.25 var(--font-mono);
    color: #6dffcf;
    letter-spacing: 0.15em;
    animation: settle 250ms 360ms both;
  }
  .result::before,
  .result::after {
    content: '';
    width: min(13vw, 9rem);
    height: 2px;
    background: linear-gradient(90deg, transparent, #49edbd);
  }
  .result::after {
    transform: scaleX(-1);
  }
  strong {
    font: 900 min(15.8vw, 13dvh, 7.5rem)/1.19 var(--font-heading);
    letter-spacing: 0.01em;
    padding-inline: 0.16em;
    margin-block: 0.02em 0.13em;
    background: linear-gradient(white 24%, #cafffa 53%, #3dfed1 85%);
    color: transparent;
    background-clip: text;
    transform: skewX(-9deg);
    filter: drop-shadow(0 0.035em #046b83) drop-shadow(0 0.06em #081222);
    animation: stamp 380ms 260ms cubic-bezier(0.16, 0.83, 0.22, 1) both;
  }
  .detail {
    color: #def7ff;
    animation-delay: 500ms;
    letter-spacing: 0.09em;
  }
  .detail i {
    width: 0.39em;
    height: 0.39em;
    transform: rotate(45deg);
    background: #4ef2c5;
  }
  @keyframes stamp {
    from {
      opacity: 0;
      transform: scale(1.18) skewX(-9deg);
    }
  }
  @keyframes settle {
    from {
      opacity: 0;
    }
  }
</style>
