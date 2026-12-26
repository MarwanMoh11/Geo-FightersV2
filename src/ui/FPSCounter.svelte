<script lang="ts">
  import { untrack } from 'svelte';
  import { uiState } from '../core/UIState.svelte';

  const limit = 45;
  let visible = $derived(uiState.showFps && uiState.gameState === 'PLAYING');
  let samples = $state.raw<number[]>([]);
  let average = $derived(
    samples.length ? Math.round(samples.reduce((sum, n) => sum + n, 0) / samples.length) : 0,
  );
  let points = $derived.by(() => {
    const ceiling = Math.max(60, ...samples);
    return samples
      .map(
        (fps, i) =>
          (i + limit - samples.length) * 2 + ',' + (22 - Math.round((fps / ceiling) * 20)),
      )
      .join(' ');
  });

  // Sample once a second even at a steady frame rate. Recording only *changes*
  // undercounts stable stretches and skews the average toward dropped frames.
  $effect(() => {
    if (!visible) return;
    samples = [untrack(() => uiState.fps)];
    const timer = setInterval(() => {
      samples = [...samples.slice(1 - limit), uiState.fps];
    }, 1000);
    return () => clearInterval(timer);
  });
</script>

{#if visible}
  <div class="fps-container tnum">
    <div class="stats-text">
      <strong class:slow={uiState.fps < 30}>{uiState.fps} FPS</strong>
      <span>Avg {average}</span>
    </div>
    {#if samples.length >= 2}
      <svg class="graph" viewBox="0 0 88 24" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 12H88 M0 22H88" stroke="#4d6481" stroke-width="0.5" stroke-dasharray="2 2" />
        <polyline {points} fill="none" stroke="#50ecc4" stroke-width="1.3" />
      </svg>
    {/if}
  </div>
{/if}

<style>
  .fps-container {
    position: fixed;
    bottom: calc(var(--safe-bottom) + 0.5rem);
    left: var(--hud-left);
    width: 8.25rem;
    padding: 0.4rem 0.55rem;
    background: var(--hud-surface);
    border: var(--hud-border);
    border-radius: 0.52rem;
    pointer-events: none;
    z-index: var(--z-hud);
    color: #c2d5ed;
    font: 600 0.7rem/1.25 var(--font-mono);
  }
  :global(body.inverted-controls) .fps-container {
    right: var(--hud-right);
    left: auto;
  }
  .stats-text {
    display: flex;
    justify-content: space-between;
    gap: 0.45rem;
  }
  strong {
    color: #75efc6;
  }
  strong.slow {
    color: #ffcb76;
  }
  .graph {
    display: block;
    width: 100%;
    height: 1.5rem;
    margin-top: 0.22rem;
  }
  @media (max-width: 900px), (max-height: 595px), (pointer: coarse) {
    .fps-container {
      width: auto;
      padding: 0.2rem 0.34rem;
      bottom: calc(var(--safe-bottom) + 0.25rem);
    }
    .graph,
    .stats-text span {
      display: none;
    }
  }
</style>
