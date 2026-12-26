<script lang="ts">
  import { uiState } from '../../core/UIState.svelte';
  import {
    startChestFanfare,
    endChestFanfare,
    playRevealStrum,
    playLevelUp,
  } from '../../core/audio';
  import { haptics } from '../../core/haptics';
  import Modal from '../Modal.svelte';
  import Icon from '../Icon.svelte';
  import RewardGlyph from './RewardGlyph.svelte';
  import './run-dialog.css';

  let revealed = $state(0);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let button = $state<HTMLButtonElement>();
  let rewards = $derived(uiState.chestRewards);
  let total = $derived(rewards.length);
  let jackpot = $derived(total >= 5);
  let done = $derived(revealed >= total);
  let open = $derived(uiState.showChestCeremony && uiState.gameState !== 'GAME_OVER');
  const titles = {
    common: 'Common cache',
    uncommon: 'Uncommon cache',
    rare: 'Rare cache',
    epic: 'Epic cache',
  };
  const tints = { common: '#b7d2ff', uncommon: '#62f1be', rare: '#5be7ff', epic: '#ce9dff' };
  let tint = $derived(jackpot ? '#ffdb72' : tints[uiState.chestRarity]);

  // Own a single outstanding timer per ceremony. A skip, party wipe or a
  // second chest replaces this reveal, including any pending sound cues.
  $effect(() => {
    if (!open) return;
    const count = rewards.length;
    revealed = 0;
    if (!count) return;
    startChestFanfare(count >= 5);
    function reveal(index: number) {
      timer = setTimeout(
        () => {
          revealed = index + 1;
          playRevealStrum(index);
          haptics.select();
          if (index + 1 < count) reveal(index + 1);
          else if (count >= 5) playLevelUp();
        },
        index === 0 ? 400 : 440,
      );
    }
    reveal(0);
    return () => {
      clearTimeout(timer);
      endChestFanfare();
    };
  });

  function advance() {
    if (!open || uiState.networkRecovery) return;
    if (!done) {
      clearTimeout(timer);
      revealed = total;
      haptics.select();
      return;
    }
    uiState.showChestCeremony = false;
    uiState.chestRewards = [];
  }

  function onKeydown(e: KeyboardEvent) {
    if (
      !open ||
      !button ||
      uiState.networkRecovery ||
      e.defaultPrevented ||
      e.altKey ||
      e.metaKey ||
      e.ctrlKey
    )
      return;
    if (!button.closest('[role="dialog"]')?.contains(document.activeElement)) return;
    if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) advance();
  }

  // The generic dialog consumes Escape. Capture the ceremony shortcut
  // first and leave all other keys to the shared focus trap.
  $effect(() => {
    if (!open) return;
    window.addEventListener('keydown', onKeydown, true);
    return () => window.removeEventListener('keydown', onKeydown, true);
  });
</script>

<Modal
  open={open && !uiState.networkRecovery}
  class="run-dialog cache-dialog"
  eyebrow={jackpot ? 'Epic cache' : 'Chest opened'}
  title={jackpot ? 'Jackpot' : titles[uiState.chestRarity]}
  size="md"
  tone={jackpot ? 'gold' : uiState.chestRarity === 'uncommon' ? 'green' : 'cyan'}
  dismissible={false}
>
  {#snippet readout()}
    <svg
      class="chest-icon"
      class:opening={revealed > 0}
      viewBox="0 0 124 90"
      aria-hidden="true"
      style:color={tint}
    >
      <g fill="currentColor">
        {#if jackpot && revealed}
          {#key revealed}
            <path
              class="spark"
              d="m6 13 1 4 4 1-4 1-1 4-1-4-4-1 4-1Zm112 25 1.5 5 4.5 1-4.5 1-1.5 5-1-5-5-1 5-1ZM85-6l1 3 3 1-3 1-1 3-1-3-3-1 3-1ZM7 59l1 4 4 1-4 1-1 4-1-4-4-1 4-1Z"
            />
          {/key}
        {/if}
        <path class="shards" d="M19 33 13 24l10 4Zm88-3 4-9-9 6Zm-44-2-4-7 4-8 4 8Z" />
        <g class="lid">
          <path
            d="M14 44 22 23l11-7h58l11 7 8 21Z"
            fill="#111d36"
            stroke="currentColor"
            stroke-width="2"
          />
          <path d="M18 40 27 24l7-4h56l7 4 9 16Z" opacity=".33" />
          <path d="m27 24 8-5h54l8 5Z" opacity=".85" />
          <path d="m36 17-6 24h9l6-24h34l6 24h9l-6-24Z" fill="#09152b" />
          <path d="M14 39h96v5H14z" />
        </g>
        <path
          d="M15 48h94l-5 28-8 6H28l-8-6Z"
          stroke="currentColor"
          fill="#0b1730"
          stroke-width="2"
        />
        <path d="M19 52h86l-4 21-7 5H30l-7-5Z" opacity=".28" />
        <path d="m28 49 4 29h9l-4-29h50l-4 29h9l4-29Z" fill="#0a1224" />
        <path d="M51 45h22v17l-11 8-11-8Z" fill="#13243c" stroke="currentColor" stroke-width="2" />
        <path d="m62 49 6 6-6 8-6-8Z" />
        <path d="M13 43h98v4H13z" fill="#fff8de" />
      </g>
    </svg>
  {/snippet}

  <div id="chest-modal" class:jackpot style:--tint={tint}>
    {#if total}
      <div class="progress">
        <strong>{done ? 'Rewards applied' : 'Opening cache'}</strong>
        <span class="pips" aria-hidden="true">
          {#each rewards as _, i (i)}<span class:on={i < revealed}></span>{/each}
        </span>
        <span class="tnum" role="status">{revealed} / {total}</span>
      </div>
      <ol class="rewards" aria-label="Rewards">
        {#each rewards as reward, i (i)}
          <li class="reward-row" class:revealed={i < revealed}>
            {#if i < revealed}
              <span class="reward-icon"><RewardGlyph name={reward.name} /></span>
              <span class="reward-name">{reward.name}</span>
              <span class="reward-detail tnum">{reward.detail}</span>
            {:else}
              <span class="reward-icon"><Icon name="lock" /></span>
              <span class="sealed">Reward {i + 1}</span>
            {/if}
          </li>
        {/each}
      </ol>
    {:else}
      <p role="status">No more rewards in this cache.</p>
    {/if}
  </div>

  {#snippet footer()}
    <button
      class="ui-btn lg continue-btn"
      class:primary={done}
      class:ready={done}
      onclick={advance}
      bind:this={button}
    >
      {#if done}Continue <Icon name="arrow" />{:else}Skip reveal <Icon name="skip" />{/if}
      <kbd class="kbd" class:pointer-only={!uiState.usingGamepad} aria-hidden="true"
        >{uiState.usingGamepad ? 'A' : 'Enter'}</kbd
      >
    </button>
  {/snippet}
</Modal>

<style>
  .chest-icon {
    width: 6.3rem;
    overflow: visible;
    filter: drop-shadow(0 0 12px color-mix(in srgb, currentColor 32%, transparent));
  }
  .lid,
  .shards {
    transition: transform 0.34s var(--ease-out-expo);
  }
  .opening .lid {
    transform: translateY(-13px);
  }
  .opening .shards {
    transform: translateY(-18px);
  }
  .progress,
  .pips {
    display: flex;
    align-items: center;
    gap: 0.8rem;
  }
  .progress {
    color: var(--tint);
    font: 700 0.86rem/1.2 var(--font-body);
    margin-bottom: 0.82rem;
  }
  .pips {
    flex: 1;
    gap: 0.22rem;
  }
  .pips span {
    height: 0.29rem;
    flex: 1;
    background: #6e8fb74f;
    border-radius: 2px;
  }
  .pips span.on {
    background: var(--tint);
  }
  .rewards {
    display: grid;
    list-style: none;
    padding: 0;
    margin: 0;
    gap: 0.42rem;
  }
  .reward-row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.76rem;
    position: relative;
    min-height: 3.7rem;
    padding: 0.53rem 0.72rem;
    background: #0a1226;
    border: 1px solid #455772;
    border-radius: 0.72rem;
    color: #b1c3df;
    overflow: hidden;
  }
  .revealed {
    color: #f2f8ff;
    border-color: color-mix(in srgb, var(--tint) 41%, #14203b);
    background: linear-gradient(110deg, color-mix(in srgb, var(--tint) 11%, #0f1b32), #0c152a);
  }
  .revealed::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(115deg, transparent 42%, #ffffff2a, transparent 58%);
    background-size: 300% 100%;
    animation: sweep 0.63s ease-out both;
    pointer-events: none;
  }
  .reward-icon {
    display: grid;
    place-items: center;
    font-size: 2.26rem;
    width: 1em;
  }
  .reward-icon :global(.ui-glyph) {
    font-size: 0.58em;
  }
  .reward-name,
  .sealed {
    font: 800 0.88rem/1.3 var(--font-body);
    overflow-wrap: anywhere;
  }
  .reward-detail {
    color: var(--tint);
    font-size: 0.82rem;
    font-weight: 800;
  }
  p {
    margin: 0.8rem 0;
    color: var(--color-text-dim);
  }
  @keyframes sweep {
    from {
      background-position: 100% center;
    }
    to {
      background-position: 0 center;
    }
  }
  @media (max-width: 420px) {
    .chest-icon {
      width: 4.8rem;
    }
    .reward-row {
      padding-inline: 0.56rem;
      gap: 0.54rem;
    }
    .reward-icon {
      font-size: 1.95rem;
    }
    .reward-name,
    .sealed {
      font-size: 0.8rem;
    }
    .reward-detail {
      font-size: 0.75rem;
    }
  }
  @media (max-height: 490px) and (min-width: 541px) {
    .chest-icon {
      width: 3.72rem;
    }
    .progress {
      font-size: 0.75rem;
      margin-bottom: 0.34rem;
    }
    .rewards {
      gap: 0.25rem;
    }
    .reward-row {
      padding: 0.24rem 0.54rem;
      gap: 0.55rem;
      border-radius: 0.46rem;
      min-height: 2.1rem;
    }
    .reward-icon {
      font-size: 1.42rem;
    }
    .reward-name,
    .sealed,
    .reward-detail {
      font-size: 0.78rem;
    }
  }
  @media (max-height: 365px) and (min-width: 541px) {
    .progress {
      display: none;
    }
    .reward-row {
      min-height: 1.7rem;
      padding-block: 0.13rem;
    }
    .reward-icon {
      font-size: 1.38rem;
    }
  }

  @media (max-height: 650px) and (max-width: 540px) {
    .chest-icon {
      width: 3.75rem;
    }
    .reward-row {
      min-height: 3.06rem;
      padding-block: 0.38rem;
    }
  }
  @media (prefers-reduced-motion: no-preference) {
    .spark {
      animation: spark 0.59s ease-out both;
      transform-origin: 50% 45%;
    }
  }
  @keyframes spark {
    from {
      opacity: 0;
      transform: scale(0.6);
    }
    25% {
      opacity: 1;
    }
    to {
      opacity: 0;
      transform: scale(1.2);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .revealed::after {
      display: none;
    }
    .lid,
    .shards {
      transition: none;
    }
  }
</style>
