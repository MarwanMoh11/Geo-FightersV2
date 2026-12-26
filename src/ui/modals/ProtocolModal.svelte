<script lang="ts">
  import { tick } from 'svelte';
  import { uiState } from '../../core/UIState.svelte';
  import { getProtocol, offerProtocolChoice, selectProtocol } from '../../core/ProtocolRegistry';
  import { playUpgradeSelect } from '../../core/audio';
  import { haptics } from '../../core/haptics';
  import Modal from '../Modal.svelte';
  import Icon, { type IconName } from '../Icon.svelte';
  import { choiceKeys } from './choiceKeys';
  import './run-dialog.css';

  const symbols: Record<string, [IconName, string]> = {
    glass_kernel: ['target', '#ff89b1'],
    mirror_process: ['copy', '#adabff'],
    overclock_loop: ['bolt', '#ffcf78'],
    scavenger_daemon: ['coin', '#ffdd6e'],
    vampiric_cache: ['health', '#ff83a2'],
    bulwark_protocol: ['shield', '#75cfff'],
    momentum_engine: ['speed', '#6ce9ff'],
    loot_surge: ['luck', '#5cf2c5'],
  };
  let grid = $state<HTMLDivElement>();
  let choices = $derived(uiState.protocolChoices.map(getProtocol).filter((p) => !!p));
  let open = $derived(
    uiState.showProtocolChoice && !uiState.showChestCeremony && !uiState.networkRecovery,
  );

  async function reload() {
    if (!open || choices.length) return;
    offerProtocolChoice();
    await tick();
    grid?.querySelector<HTMLButtonElement>('[data-choice]')?.focus();
  }
  function pick(id: string) {
    if (!open || !uiState.protocolChoices.includes(id)) return;
    playUpgradeSelect();
    haptics.select();
    selectProtocol(id);
  }
</script>

<svelte:window onkeydown={(e) => open && choiceKeys(e, grid)} />
<Modal
  {open}
  class="run-dialog protocol-dialog"
  eyebrow={uiState.isMultiplayer
    ? 'Co-op · Your fighter'
    : uiState.showProtocolTip
      ? 'First flight'
      : 'Run modifier'}
  title="Choose a protocol"
  subtitle={uiState.showProtocolTip
    ? uiState.usingGamepad
      ? 'Try Vampiric Cache for healing. D-pad to browse · A to choose'
      : 'Try Vampiric Cache to heal as you fly. Choose any of the three.'
    : uiState.usingGamepad
      ? 'Both effects last this run. D-pad to browse · A to choose'
      : 'Each benefit comes with a cost. Both last for this run.'}
  size="lg"
  tone="cyan"
  dismissible={false}
>
  {#if choices.length}
    <div class="choice-grid" bind:this={grid}>
      {#each choices as proto, i (proto.id)}
        {@const [glyph, tint] = symbols[proto.id] ?? ['chip', '#6ce9ff']}
        {@const [benefit, ...cost] = proto.description.split('. ')}
        <button
          class="proto-card choice-card"
          style:--tint={tint}
          data-choice
          aria-keyshortcuts={String(i + 1)}
          onclick={() => pick(proto.id)}
        >
          <span class="mark" aria-hidden="true"><Icon name={glyph} /></span>
          <span class="choice-copy">
            <span class="choice-name proto-name">{proto.name}</span>
            <span class="choice-desc">
              <span class="benefit">{benefit}{cost.length ? '.' : ''}</span>
              {#if cost.length}<span class="cost">{cost.join('. ')}</span>{/if}
            </span>
          </span>
          {#if !uiState.usingGamepad}
            <kbd class="hotkey kbd pointer-only" aria-hidden="true">{i + 1}</kbd>
          {/if}
        </button>
      {/each}
    </div>
  {:else}
    <div class="empty-choice" role="status">
      No protocols available.
      <button class="ui-btn primary" onclick={reload}>Load protocols</button>
    </div>
  {/if}
</Modal>

<style>
  .proto-card {
    background-image:
      linear-gradient(
        120deg,
        transparent 0 45%,
        #fff1 45% 45.5%,
        transparent 45.5% 47%,
        #fff1 47% 47.5%,
        transparent 47.5% 100%
      ),
      radial-gradient(
        ellipse 150% 85% at 0 0,
        color-mix(in srgb, var(--tint) 15%, transparent),
        transparent
      );
    background-size:
      100% 7.1rem,
      100% 100%;
    background-repeat: no-repeat;
    min-height: 13.5rem;
  }
  .proto-card .mark {
    position: relative;
    display: grid;
    place-items: center;
    width: 4.75rem;
    aspect-ratio: 1;
    color: var(--tint);
    font-size: 2.3rem;
    isolation: isolate;
  }
  .mark::before,
  .mark::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    background: var(--tint);
    clip-path: polygon(50% 0, 94% 24%, 94% 76%, 50% 100%, 6% 76%, 6% 24%);
  }
  .mark::after {
    inset: 2px;
    background: radial-gradient(
      circle at 50% 40%,
      color-mix(in srgb, var(--tint) 25%, #0b172c),
      #0c142a
    );
  }
  .mark :global(svg) {
    filter: drop-shadow(0 0 5px color-mix(in srgb, var(--tint) 48%, transparent));
  }
  .proto-name {
    font-family: var(--font-heading);
  }
  .choice-desc {
    display: grid;
    gap: 0.34rem;
  }
  .benefit {
    color: #7ef7d1;
    font-weight: 700;
  }
  .cost {
    color: #ffb3c6;
  }
  .hotkey {
    position: absolute;
    top: 1rem;
    right: 1rem;
  }
  @media (max-width: 700px) and (min-height: 491px), (max-width: 540px) {
    .proto-card {
      min-height: 0;
      background-size:
        7.5rem 100%,
        100% 100%;
    }
    .proto-card .mark {
      width: 3.45rem;
      font-size: 1.57rem;
    }
    .choice-desc {
      gap: 0.13rem;
    }
    .hotkey {
      display: none;
    }
  }
  @media (max-height: 490px) and (min-width: 541px) {
    .proto-card {
      min-height: 0;
      background-size:
        100% 3.4rem,
        100% 100%;
    }
    .proto-card .mark {
      width: 2.8rem;
      font-size: 1.42rem;
    }
    .hotkey {
      top: 0.6rem;
      right: 0.65rem;
    }
    .choice-desc {
      gap: 0.19rem;
    }
  }
  @media (max-width: 360px) {
    .proto-card .mark {
      width: 2.45rem;
      font-size: 1.25rem;
    }
  }
</style>
