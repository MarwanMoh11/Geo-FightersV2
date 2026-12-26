<script lang="ts">
  import { uiState } from '../core/UIState.svelte';
  import { controlsEnabled } from '../systems/InputSystem';
  import Icon from './Icon.svelte';
  import RewardGlyph from './modals/RewardGlyph.svelte';

  const inGame = $derived(controlsEnabled() && !uiState.dive && !uiState.breachPrompt);
  const cache = $derived(inGame && uiState.isMultiplayer ? uiState.cacheFeed[0] : undefined);
  const tints = { common: '#bfdcff', uncommon: '#62f1be', rare: '#5be7ff', epic: '#ffda79' };

  // One non-interactive lane for rewards and notifications. Read every roll
  // in order, pausing while a menu or a breach obscures the arena.
  $effect(() => {
    if (!cache) return;
    const timer = setTimeout(() => uiState.cacheFeed.shift(), cache.count === 1 ? 2800 : 1650);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    if (!uiState.toast || cache) return;
    const timer = setTimeout(() => (uiState.toast = ''), 4000);
    return () => clearTimeout(timer);
  });

  const trophy = '🏆 ';
  const award = $derived(
    uiState.toast.startsWith(trophy) ? uiState.toast.slice(trophy.length).split(' — ') : null,
  );
  // The debrief already lists every earned unlock. Keep notices off dialogs,
  // breach controls and the pilot's firing line.
  const visible = $derived(
    inGame || uiState.gameState === 'MENU' || (uiState.gameState === 'GAME_OVER' && !award),
  );
</script>

{#if cache}
  {#key cache}
    {@const position = cache.count > 1 ? ' ' + cache.index + '/' + cache.count : ''}
    {@const result = cache.detail.replace(/^LV \d+ → /, 'LV ')}
    <div
      class="toast in-game cache-receipt"
      class:fps={uiState.showFps}
      style:--tint={tints[cache.rarity]}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <span class="mark"><RewardGlyph name={cache.name} /></span>
      <span class="receipt">
        <span class="rarity">{cache.rarity}{position} · {result}</span>
        <strong>{cache.name}</strong>
      </span>
    </div>
  {/key}
{:else if uiState.toast && visible}
  {#key uiState.toast}
    <div
      class="toast glass"
      class:in-game={inGame}
      class:fps={uiState.showFps}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {#if award}
        <Icon name="trophy" />
        <span
          >{#if award[1]}<small>{award[0]}</small>{/if}{award[1] ?? award[0]}</span
        >
      {:else}
        {uiState.toast}
      {/if}
    </div>
  {/key}
{/if}

<style>
  .toast {
    position: fixed;
    left: 50%;
    top: calc(1rem + var(--safe-top));
    transform: translateX(-50%);
    z-index: var(--z-toast);
    width: max-content;
    max-width: min(calc(100vw - var(--safe-left) - var(--safe-right) - 1.5rem), 26rem);
    padding: 0.6rem 1.1rem;
    border-radius: var(--r-pill);
    font-size: var(--fs-label);
    font-weight: 600;
    line-height: 1.35;
    color: var(--color-text-main);
    text-align: center;
    overflow-wrap: anywhere;
    pointer-events: none;
    animation: toast-in 0.2s ease-out both;
  }
  .toast.in-game {
    --edge: var(--hud-left);
    --bottom: var(--hud-edge);
    left: var(--edge);
    top: auto;
    transform: none;
    bottom: calc(var(--safe-bottom) + var(--bottom));
    max-width: min(20rem, max(8rem, calc(50vw - var(--edge) - 128px)));
    display: flex;
    gap: 0.5rem;
    align-items: center;
    padding: 0.53rem 0.76rem;
    border: var(--hud-border);
    border-radius: 0.62rem;
    color: #f3f8ff;
    background: var(--hud-surface);
    box-shadow: var(--hud-shadow);
    text-align: left;
    font: 700 0.8rem/1.25 var(--font-body);
  }
  .toast.in-game.fps {
    --bottom: 4.75rem;
  }
  :global(body.inverted-controls) .toast.in-game {
    --edge: var(--hud-right);
    left: auto;
    right: var(--edge);
  }
  .toast > :global(svg) {
    color: #ffd75e;
    flex: none;
    width: 1.25rem;
    height: 1.25rem;
  }
  .toast.cache-receipt {
    --glint: color-mix(in srgb, var(--tint) 48%, #172743);
    border-color: var(--glint);
    border-inline-start: 3px solid var(--tint);
    padding: 0.39rem 0.65rem 0.39rem 0.46rem;
    gap: 0.55rem;
  }
  .mark {
    font-size: 2rem;
  }
  .receipt {
    display: grid;
    gap: 0.14rem;
    min-width: 0;
  }
  .receipt strong,
  .rarity {
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
  }
  .rarity {
    font-size: 0.67rem;
    color: var(--tint);
    text-transform: uppercase;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.04em;
  }
  small {
    display: block;
    color: #ffda79;
    margin-bottom: 0.16rem;
    font-size: 0.73rem;
  }
  @media (max-width: 900px), (max-height: 595px), (pointer: coarse) {
    .toast.in-game {
      padding: 0.36rem 0.5rem;
      gap: 0.35rem;
      font-size: 0.73rem;
    }
    .toast.in-game.fps {
      --bottom: 1.96rem;
    }
    .toast.in-game > :global(svg) {
      width: 1rem;
      height: 1rem;
    }
    .toast.cache-receipt {
      padding: 4px 7px 4px 5px;
      gap: 5px;
      font-size: 11px;
    }
    .mark {
      font-size: 25px;
    }
    .rarity {
      font-size: 10px;
      letter-spacing: 0;
    }
    .toast.in-game small {
      position: absolute;
      width: 1px;
      height: 1px;
      clip-path: inset(50%);
      overflow: hidden;
    }
  }
  @media (max-width: 500px) and (orientation: portrait) {
    .toast.in-game {
      /* Reserve the full Ping button, including its desktop keyboard hint. */
      max-width: min(20rem, calc(100vw - var(--safe-left) - var(--safe-right) - 126px));
    }
  }
  @media (max-width: 665px) and (orientation: landscape) {
    .mark {
      display: none;
    }
    .receipt strong {
      font-size: 10px;
      letter-spacing: -0.015em;
    }
  }
  @keyframes toast-in {
    from {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .toast {
      animation: none;
    }
  }
</style>
