<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { currentRun, getTodaysQuests } from '../../core/DailyManager';
  import { questProgress } from '../../core/quests';
  import { uiState } from '../../core/UIState.svelte';
  import Icon from '../Icon.svelte';

  const quests = getTodaysQuests();
  // In a live co-op menu the HUD clock still advances. Update the three
  // counters once per second without watching the entire combat inventory.
  const second = $derived(Math.floor(uiState.gameTime));
  const goals = $derived.by(() => {
    void second;
    const run = untrack(currentRun);
    return quests.map(({ def, claimed }) => ({ def, claimed, ...questProgress(def, run) }));
  });
  const done = $derived(goals.filter((g) => g.claimed || g.complete).length);
  const time = (seconds: number) =>
    Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  async function reveal(e: Event) {
    const panel = e.currentTarget as HTMLDetailsElement;
    if (!panel.open) return;
    await tick();
    panel.scrollIntoView({ block: 'nearest' });
  }
</script>

<details class="quests" ontoggle={reveal}>
  <summary
    ><Icon name="target" />Today's quests <span class="tnum">{done}/{goals.length}</span></summary
  >
  <ol>
    {#each goals as { def, claimed, complete, current, percent } (def.id)}
      <li class:done={complete || claimed}>
        <div>
          <span>{def.description}</span>
          <strong class="tnum">
            {#if claimed}<Icon name="check" /> Paid
            {:else if complete}<Icon name="check" /> +{def.reward}
            {:else if def.clock}{time(current)} / {time(def.target)}
            {:else}{current} / {def.target}{/if}
          </strong>
        </div>
        <div class="ui-meter" aria-hidden="true">
          <i style:width={(claimed ? 100 : percent) + '%'}></i>
        </div>
      </li>
    {/each}
  </ol>
  <p>Finish the run to bank credits. Quests reset at midnight UTC.</p>
</details>

<style>
  details {
    scroll-margin-block: 0.5rem;
    border-radius: 0.65rem;
    border: 1px solid #85b8fc45;
    background: #060d1e66;
  }
  summary {
    min-height: var(--tap);
    display: flex;
    align-items: center;
    padding: 0.4rem 0.82rem;
    gap: 0.52rem;
    list-style: none;
    cursor: pointer;
    color: var(--color-text-main);
    font: 650 0.87rem/1.2 var(--font-body);
  }
  summary::-webkit-details-marker {
    display: none;
  }
  summary:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: -3px;
    border-radius: 0.6rem;
  }
  summary :global(svg) {
    color: #58f0ff;
  }
  summary span {
    margin-left: auto;
    color: #afc6e6;
  }
  summary::after {
    content: '';
    width: 0.42rem;
    height: 0.42rem;
    border-right: 2px solid currentColor;
    border-bottom: 2px solid currentColor;
    transform: translateY(-2px) rotate(45deg);
    margin: 0 0.12rem 0 0.24rem;
  }
  details[open] summary::after {
    transform: translateY(2px) rotate(225deg);
  }
  ol {
    list-style: none;
    margin: 0;
    padding: 0.25rem 0.86rem;
    display: grid;
    gap: 0.84rem;
  }
  li > div:first-child,
  strong {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  li > div:first-child {
    justify-content: space-between;
    font: 600 0.82rem/1.35 var(--font-body);
  }
  strong {
    flex-shrink: 0;
    font-size: 0.78rem;
    color: #c6dbf6;
  }
  .ui-meter {
    margin-top: 0.26rem;
    height: 0.27rem;
  }
  .ui-meter i {
    display: block;
    background: #54dff7;
    height: 100%;
  }
  .done strong {
    color: #55efc1;
  }
  .done .ui-meter i {
    background: #55efc1;
  }
  p {
    margin: 0.55rem 0.86rem 0.8rem;
    color: var(--color-text-dim);
    font: 500 0.78rem/1.4 var(--font-body);
  }
  /* Let all three meters and the payout note fit between the fixed bars
     on the shortest phones while preserving a full-size summary target. */
  @media (max-height: 380px) and (orientation: landscape) {
    ol {
      padding-block: 0;
      gap: 0.42rem;
    }
    li > div:first-child {
      line-height: 1.16;
    }
    .ui-meter {
      margin-top: 0.19rem;
      height: 0.22rem;
    }
    p {
      margin-block: 0.45rem 0.55rem;
      line-height: 1.22;
    }
  }
</style>
