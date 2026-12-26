<script lang="ts">
  import { uiState } from '../core/UIState.svelte';
  import { startBreach, useSkeletonKey } from '../systems/BreachSystem';
  import Icon from './Icon.svelte';

  const touch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const pad = $derived(uiState.usingGamepad);
  const showKeys = $derived(pad || !touch);
  let prompt = $derived(uiState.breachPrompt);
  let charged = $derived(touch && uiState.overloadCharge >= 100 && !uiState.overloadActive);
</script>

{#if prompt && !uiState.breach && !uiState.hazardWarning}
  <div class="dock" class:party={uiState.isMultiplayer} class:charged>
    <section class="breach-prompt" style:--accent={prompt.color} aria-label={prompt.name}>
      <header>
        <Icon name={prompt.opened ? 'unlock' : 'lock'} />
        <strong>{prompt.name}</strong>
        <span class="rating" aria-label="Security level {prompt.security} of 3">
          Security {prompt.security}/3
        </span>
      </header>
      {#if prompt.rootkit}
        <p>
          <Icon name="chip" />
          {uiState.exploitSlots.some(Boolean)
            ? 'Win at 80% Trace or less for an exploit.'
            : 'Win the dive to earn your first exploit.'}
        </p>
      {/if}
      <div class="actions">
        <button class="bp-btn main" onclick={() => startBreach(false)}>
          <span
            >Jack in {#if showKeys}<kbd>{pad ? 'X' : 'E'}</kbd>{/if}</span
          >
          <small>Hack & dive</small>
        </button>
        <button class="bp-btn oc" onclick={() => startBreach(true)}>
          <span
            >Overclock {#if showKeys}<kbd>{pad ? 'RB' : 'Q'}</kbd>{/if}</span
          >
          <small>Harder · bonus loot</small>
        </button>
        {#if prompt.hasKey}
          <button class="bp-btn key" onclick={useSkeletonKey}>
            <span
              >Key {#if showKeys}<kbd>{pad ? 'LB' : 'F'}</kbd>{/if}</span
            >
            <small>Skip both</small>
          </button>
        {/if}
      </div>
    </section>
  </div>
{/if}

<style>
  .dock {
    position: fixed;
    z-index: var(--z-prompt);
    left: calc(var(--safe-left) + 12px);
    right: calc(var(--safe-right) + 12px);
    bottom: calc(var(--safe-bottom) + clamp(12px, 4vh, 40px));
    display: flex;
    justify-content: center;
    pointer-events: none;
  }
  .breach-prompt {
    display: grid;
    gap: 9px;
    width: min(398px, 100%);
    padding: 12px;
    background: linear-gradient(120deg, color-mix(in srgb, var(--accent) 8%, #0d1930), #071025 80%);
    border: 1px solid color-mix(in srgb, var(--accent) 62%, #122641);
    border-radius: 15px;
    box-shadow: 0 6px 25px #0109188c;
    color: #f0f5ff;
  }
  header,
  p,
  .bp-btn span,
  .rating {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  header :global(svg),
  p :global(svg) {
    width: 16px;
    height: 16px;
    flex: none;
    color: var(--accent);
  }
  strong {
    font: 800 14px/1.2 var(--font-heading);
    text-transform: uppercase;
    color: var(--accent);
  }
  .rating {
    margin-left: auto;
    color: #c1d4ec;
    white-space: nowrap;
    font: 700 11px/1 var(--font-mono);
  }
  p {
    margin: 0;
    color: #c8dbf3;
    font: 600 12px/1.28 var(--font-body);
  }
  p :global(svg) {
    color: #dfabff;
  }
  .actions {
    display: flex;
    gap: 7px;
  }
  .bp-btn {
    display: grid;
    align-content: center;
    justify-items: center;
    flex: 1.3 1 auto;
    gap: 4px;
    min-height: 54px;
    padding: 6px;
    background: #142643;
    box-shadow: inset 0 1px #ffffff11;
    border: 1px solid #324c6c;
    border-radius: 9px;
    color: #f3f9ff;
    cursor: pointer;
    touch-action: manipulation;
    font: 800 14px/1 var(--font-body);
  }
  .main {
    color: #061322;
    background: var(--accent);
    border-color: transparent;
  }
  .key {
    flex-grow: 0.7;
    color: #ffdb82;
  }
  small {
    font: 600 11px/1.12 var(--font-body);
    opacity: 0.91;
  }
  kbd {
    border: 1px solid currentColor;
    font: 700 11px/1.2 var(--font-mono);
    padding: 1px 4px;
    border-radius: 4px;
  }
  .bp-btn:active {
    filter: brightness(0.82);
  }
  .bp-btn:focus-visible {
    outline: 2px solid white;
    outline-offset: 2px;
  }
  @media (hover: hover) {
    .bp-btn:hover {
      filter: brightness(1.15);
    }
  }
  @media (max-height: 520px), (max-width: 540px) {
    .dock {
      bottom: calc(var(--safe-bottom) + 8px);
    }
    .breach-prompt {
      padding: 8px;
      gap: 6px;
      border-radius: 11px;
    }
    .actions {
      gap: 5px;
    }
    .bp-btn {
      min-height: 46px;
      font-size: 13px;
      padding: 5px 4px;
    }
    small {
      font-size: 10.5px;
    }
    p {
      font-size: 11px;
    }
    strong {
      font-size: 12px;
    }
    .rating {
      font-size: 10px;
    }
  }
  @media (max-width: 650px) and (orientation: portrait) {
    .party {
      bottom: calc(var(--safe-bottom) + 78px);
    }
    .charged.party {
      right: calc(var(--safe-right) + 94px);
    }
    :global(body.inverted-controls) .charged.party {
      left: calc(var(--safe-left) + 94px);
      right: calc(var(--safe-right) + 12px);
    }
  }
  @media (max-height: 520px) and (orientation: landscape) {
    .party {
      padding-right: 148px;
    }
    :global(body.inverted-controls) .party {
      padding-left: 148px;
      padding-right: 0;
    }
  }
</style>
