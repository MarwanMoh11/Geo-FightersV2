<script lang="ts">
  import Icon from '../Icon.svelte';
  import Modal from '../Modal.svelte';
  import { uiState, saveLocal } from '../../core/UIState.svelte';
  import { ARENAS, type ArenaId } from '../../core/LevelData';
  import { isArenaUnlocked } from '../../core/ProgressManager';
  import { playMenuClick } from '../../core/audio';

  const { onclose }: { onclose: () => void } = $props();
  const decks: {
    id: ArenaId;
    name: string;
    hazard: string;
    description: string;
    accent: string;
  }[] = [
    {
      id: 'pit',
      name: 'The Pit',
      hazard: 'Maglev',
      description: 'Cross the tracks between trains. Lead the horde into the train’s path.',
      accent: '#59ebff',
    },
    {
      id: 'data_core',
      name: 'Data Core',
      hazard: 'Orbital strikes',
      description:
        'Weave through the server banks. Draw enemies into the red circles, then escape the blast.',
      accent: '#c7a5ff',
    },
  ];
  function choose(id: ArenaId) {
    if (!isArenaUnlocked(id)) return;
    uiState.arenaId = id;
    saveLocal('geo_arena', id);
    playMenuClick();
    onclose();
  }
</script>

<Modal
  title="Choose arena"
  eyebrow="Survival & co-op"
  subtitle="Your squad joins the arena you host. Daily runs take place in The Pit."
  size="lg"
  {onclose}
  backdropClose
>
  <div class="decks">
    {#each decks as deck (deck.id)}
      {@const locked = !isArenaUnlocked(deck.id)}
      {@const selected = uiState.arenaId === deck.id}
      <button
        class="deck"
        class:selected
        class:locked
        style:--accent={deck.accent}
        onclick={() => choose(deck.id)}
        disabled={locked}
        aria-pressed={selected}
        aria-label={deck.name + (locked ? ', unlock with one victory' : '')}
      >
        <svg class="map" viewBox="-110 -77 220 154" aria-hidden="true">
          <defs>
            <pattern id={'grid-' + deck.id} width="10" height="10" patternUnits="userSpaceOnUse">
              <path
                d="M 10 0 H 0 V 10"
                fill="none"
                stroke="currentColor"
                stroke-opacity=".10"
                stroke-width=".65"
              />
            </pattern>
          </defs>
          <rect x="-108" y="-75" width="216" height="150" fill={'url(#grid-' + deck.id + ')'} />
          <rect
            x="-69.5"
            y="-69.5"
            width="139"
            height="139"
            rx="4"
            fill="currentColor"
            fill-opacity=".05"
            stroke="currentColor"
          />
          {#if deck.id === 'pit'}
            <path d="M-70 0H70" stroke="currentColor" stroke-width="6" stroke-opacity=".29" />
            <path d="M-70 0H70" stroke="currentColor" stroke-width="1" stroke-dasharray="5 4" />
            <circle cx="0" cy="-20" r="11" fill="none" stroke="currentColor" />
          {:else}
            {#each [7, 21, 28, 46] as r}
              <circle
                {r}
                fill="none"
                stroke="currentColor"
                stroke-opacity=".32"
                stroke-width=".8"
              />
            {/each}
            <path
              d="M-48 -48L48 48M48 -48L-48 48"
              stroke="currentColor"
              stroke-width="1.25"
              stroke-opacity=".4"
            />
          {/if}
          {#each ARENAS[deck.id].obstacles as o (o.id)}
            {#if !o.id.startsWith('wall_')}
              <rect
                x={o.x - o.width / 2}
                y={o.z - o.depth / 2}
                width={o.width}
                height={o.depth}
                rx="1"
                fill="currentColor"
                fill-opacity=".45"
                stroke="currentColor"
                stroke-width=".75"
              />
            {/if}
          {/each}
          <path d="M0-4L3 3L0 2L-3 3Z" fill="#fff" />
        </svg>
        <span class="copy">
          <small>{deck.hazard}</small>
          <strong>{deck.name}</strong>
          <span>{deck.description}</span>
          <b
            ><Icon name={locked ? 'lock' : selected ? 'check' : 'arrow'} />{locked
              ? 'Win a run to unlock'
              : selected
                ? 'Selected'
                : 'Select arena'}</b
          >
        </span>
      </button>
    {/each}
  </div>
</Modal>

<style>
  .decks {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1rem;
    padding: 0.25rem;
  }
  .deck {
    appearance: none;
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 1rem;
    padding: 1rem;
    background: linear-gradient(150deg, #14223b, #0a1124);
    border: 1px solid #3b506e;
    border-radius: 16px;
    color: #eaf5ff;
    cursor: pointer;
  }
  .deck:is(:hover, :focus-visible, .selected):enabled {
    border-color: var(--accent);
    box-shadow: inset 0 0 24px color-mix(in srgb, var(--accent) 9%, transparent);
  }
  .deck.locked {
    cursor: default;
    opacity: 1;
  }
  .deck.locked .map {
    opacity: 0.62;
  }
  .map {
    width: 100%;
    max-height: clamp(135px, 27vh, 235px);
    color: var(--accent);
    border-radius: 9px;
    background: radial-gradient(color-mix(in srgb, var(--accent) 12%, #0d162a), #060e20);
  }
  .copy {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.5rem;
    font: 500 0.92rem/1.35 var(--font-body);
    color: #bacbe1;
  }
  strong {
    font: 800 1.28rem var(--font-heading);
    color: white;
  }
  b,
  small {
    display: flex;
    align-items: center;
    gap: 0.4em;
    color: var(--accent);
    font: 750 0.8rem var(--font-mono);
  }
  small {
    text-transform: uppercase;
    letter-spacing: 0.08em;
    font-size: 0.7rem;
  }
  b {
    margin-top: auto;
    padding-top: 0.65rem;
  }
  b :global(svg) {
    width: 17px;
    height: 17px;
  }
  @media (max-width: 600px), (max-height: 520px) {
    .decks {
      gap: 0.65rem;
      grid-template-columns: 1fr;
    }
    .deck {
      flex-direction: row;
      align-items: center;
      padding: 12px;
      gap: 12px;
    }
    .map {
      width: 30%;
      height: auto;
    }
    .copy {
      font-size: 0.8rem;
      gap: 5px;
    }
    strong {
      font-size: 1rem;
    }
    b {
      font-size: 0.72rem;
      padding-top: 4px;
    }
  }
</style>
