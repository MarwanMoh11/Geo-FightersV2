<script lang="ts">
  import { uiState, saveLocal } from '../../core/UIState.svelte';
  import { CHARACTERS, getCharacter } from '../../core/CharacterRegistry';
  import {
    getUnlockCondition,
    getLifetimeStats,
    isCharacterUnlocked,
  } from '../../core/ProgressManager';
  import {
    CORRUPTION_MAX,
    CORRUPTION_STANDARD,
    corruptionTierName,
    corruptionHp,
    corruptionDamage,
    corruptionSpeed,
    corruptionXp,
    corruptionCredits,
  } from '../../core/corruption';
  import { playMenuClick } from '../../core/audio';
  import { haptics } from '../../core/haptics';
  import Slider from '../controls/Slider.svelte';
  import Icon from '../Icon.svelte';
  import Modal from '../Modal.svelte';
  import FighterArt from './FighterArt.svelte';

  let { onclose, ondeploy }: { onclose: () => void; ondeploy: (id: string) => void } = $props();
  let preview = $state(uiState.selectedCharacter);
  let rail: HTMLDivElement;
  const unlocked = CHARACTERS.filter((c) => isCharacterUnlocked(c.id)).length;
  let fighter = $derived(getCharacter(preview));
  let locked = $derived(!isCharacterUnlocked(fighter.id));
  let condition = $derived(locked ? getUnlockCondition('character', fighter.id) : null);
  let progress = $derived(
    condition ? Math.min(1, condition.progress(getLifetimeStats()) / condition.target) : 0,
  );
  let threat = $derived(uiState.corruption);
  const pct = (multiplier: number) => Math.round((multiplier - 1) * 100);

  function setCorruption(next: number) {
    uiState.corruption = Math.max(0, Math.min(CORRUPTION_MAX, Math.round(next)));
    saveLocal('geo_corruption_v3', JSON.stringify(uiState.corruption));
  }

  function select(id: string) {
    if (id === preview) return;
    haptics.select();
    playMenuClick();
    preview = id;
  }

  function navigate(event: KeyboardEvent, index: number) {
    const cols = getComputedStyle(rail).gridTemplateColumns.split(' ').length;
    const delta: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowDown: cols,
      ArrowUp: -cols,
    };
    if (!(event.key in delta)) return;
    event.preventDefault();
    const next = (index + delta[event.key] + CHARACTERS.length) % CHARACTERS.length;
    select(CHARACTERS[next].id);
    rail.querySelectorAll('button')[next].focus();
  }
</script>

<Modal class="menu-sheet" title="Choose your fighter" size="lg" tone="cyan" {onclose}>
  {#snippet readout()}
    <span class="ui-chip cyan tnum">{unlocked}/{CHARACTERS.length}</span>
  {/snippet}

  <div class="loadout">
    <section
      class="feature"
      aria-live="polite"
      style:--fighter={'#' + fighter.color.toString(16).padStart(6, '0')}
    >
      <div class="art"><FighterArt {fighter} /></div>
      <div class="details">
        <h3>
          {fighter.name}{#if locked}<span class="lock"><Icon name="lock" />Locked</span>{/if}
        </h3>
        <span class="weapon">{fighter.weaponName}</span>
        <p class="ability">
          <strong><Icon name="bolt" />{fighter.mechanic.name} · {fighter.mechanic.duration}s</strong
          >
          {fighter.mechanic.description}
        </p>
        <div class="stats">
          {#each fighter.statPreview as stat (stat)}
            {@const [key, value] = stat.split(':')}
            <span>{key} <b>{value?.trim()}</b></span>
          {/each}
        </div>
        {#if locked}
          <div class="progress">
            <span>{condition?.description ?? 'Keep playing to unlock.'}</span>
            <span class="tnum">{Math.floor(progress * 100)}%</span>
            <div class="ui-meter">
              <div class="ui-meter-fill" style:width={progress * 100 + '%'}></div>
            </div>
          </div>
        {/if}
      </div>
    </section>

    <div bind:this={rail} class="rail" role="group" aria-label="Fighter roster">
      {#each CHARACTERS as item, i (item.id)}
        {@const itemLocked = !isCharacterUnlocked(item.id)}
        <button
          class="thumb"
          class:locked={itemLocked}
          aria-pressed={fighter.id === item.id}
          aria-label={item.name + (itemLocked ? ', locked' : '')}
          style:--fighter={'#' + item.color.toString(16).padStart(6, '0')}
          onclick={() => select(item.id)}
          onkeydown={(event) => navigate(event, i)}
        >
          <span class="mini"><FighterArt fighter={item} /></span>
          <span>{item.name}</span>
          {#if itemLocked}<span class="padlock"><Icon name="lock" /></span>{/if}
        </button>
      {/each}
    </div>

    <div class="threat">
      <Slider
        id="corruption-dial"
        label="Corruption"
        value={threat}
        min={0}
        max={CORRUPTION_MAX}
        display={`${threat} · ${corruptionTierName(threat)}`}
        oninput={setCorruption}
      />
      <p>
        {#if threat === 0}
          Raise corruption for tougher enemies, more XP and more credits.
        {:else}
          +{pct(corruptionHp(threat))}% enemy HP · +{pct(corruptionXp(threat))}% XP · +{pct(
            corruptionCredits(threat),
          )}% credits{#if threat > CORRUPTION_STANDARD}
            · Enemy damage +{pct(corruptionDamage(threat))}% · Enemy speed +{pct(
              corruptionSpeed(threat),
            )}%{/if}
        {/if}
      </p>
    </div>
  </div>

  {#snippet footer()}
    <button class="ui-btn ghost" onclick={onclose}>Back</button>
    <button
      class="ui-btn primary lg deploy"
      disabled={locked || !uiState.engineReady}
      onclick={() => ondeploy(fighter.id)}
    >
      {locked ? 'Locked' : uiState.engineReady ? `Deploy ${fighter.name}` : 'Preparing arena…'}
    </button>
  {/snippet}
</Modal>

<style>
  .feature {
    display: grid;
    grid-template-columns: 34% 1fr;
    align-items: center;
    gap: 3%;
    padding: 1.4rem;
    border: 1px solid color-mix(in srgb, var(--fighter) 40%, transparent);
    border-radius: var(--r-lg);
    background:
      radial-gradient(
        ellipse 36% 95% at 18% 50%,
        color-mix(in srgb, var(--fighter) 22%, transparent),
        transparent
      ),
      linear-gradient(110deg, #20284695, #11193285);
  }
  .art {
    width: 100%;
    height: 9rem;
  }
  .details {
    min-width: 0;
  }
  h3 {
    margin: 0;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.5em;
    font: 800 clamp(1.125rem, 4.6vw, 1.5rem)/1.25 var(--font-heading);
    letter-spacing: 0.04em;
  }
  .lock {
    display: flex;
    align-items: center;
    gap: 0.4em;
    color: #c1cae2;
    font: 600 0.75rem/1.2 var(--font-body);
  }
  .weapon {
    display: block;
    margin-top: 0.18rem;
    color: color-mix(in srgb, var(--fighter) 65%, white);
    font: 700 0.78rem/1.35 var(--font-mono);
    text-transform: uppercase;
  }
  p {
    margin: 0.72rem 0;
    font-size: var(--fs-label);
    color: #c2cee2;
    line-height: 1.46;
  }
  .ability strong {
    display: flex;
    align-items: center;
    gap: 0.3em;
    color: #ffda7b;
    font-weight: 720;
  }
  .stats {
    display: flex;
    gap: 0.5rem 0.85rem;
    flex-wrap: wrap;
    color: #a5b7d9;
    font: 500 0.73rem/1.2 var(--font-mono);
    text-transform: uppercase;
  }
  .stats b {
    color: #fff;
  }
  .progress {
    display: flex;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.36rem;
    align-items: center;
    margin-top: 0.8rem;
    font-size: var(--fs-caption);
    font-weight: 600;
    color: #c4d4ef;
  }
  .progress .ui-meter {
    flex-basis: 100%;
  }
  .progress .ui-meter-fill {
    background: var(--fighter);
  }
  .rail {
    margin-block: 1rem;
    display: grid;
    grid-template-columns: repeat(8, minmax(0, 1fr));
    gap: 0.45rem;
  }
  .thumb {
    all: unset;
    position: relative;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    gap: 0.1rem;
    min-height: 4.7rem;
    padding: 0.2rem;
    border: 1px solid var(--color-border);
    border-radius: var(--r-md);
    background: var(--surface-2);
    color: #c8d5ec;
    font: 700 var(--fs-caption)/1.2 var(--font-mono);
  }
  .mini {
    width: 90%;
    height: 2.7rem;
  }
  .locked .mini {
    opacity: 0.62;
  }
  .thumb:hover {
    background: var(--surface-3);
    border-color: #7d8aa9;
  }
  .thumb[aria-pressed='true'] {
    border-color: var(--fighter);
    background: color-mix(in srgb, var(--fighter) 12%, transparent);
    color: #fff;
  }
  .thumb[aria-pressed='true'] .mini {
    opacity: 1;
  }
  .thumb:focus-visible {
    outline: 2px solid white;
    outline-offset: 2px;
  }
  .padlock {
    position: absolute;
    top: 0.12rem;
    right: 0.2rem;
    display: grid;
    place-items: center;
    font-size: 0.9rem;
    color: #c1cbe1;
  }
  .threat {
    padding: 1rem;
    border-radius: var(--r-md);
    border: 1px solid var(--color-border);
    background: var(--surface-2);
  }
  .threat :global(input:focus-visible) {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
  .threat p {
    margin: 0;
    font-size: var(--fs-caption);
  }
  .ui-btn.deploy {
    flex: 2;
    padding: 0.7rem;
  }
  @media (max-width: 640px), (max-height: 560px) and (min-width: 541px) {
    .rail {
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 0.32rem;
      margin-block: 0.65rem;
    }
    .thumb {
      min-height: 3.65rem;
    }
    .mini {
      height: 2.1rem;
    }
    .feature {
      grid-template-columns: minmax(4.5rem, 32%) 1fr;
      padding: 0.75rem;
      gap: 0.8rem;
    }
    .art {
      height: 5.25rem;
    }
    .details {
      display: contents;
    }
    h3,
    .weapon {
      grid-column: 2;
    }
    .art {
      grid-row: 1 / span 2;
    }
    h3 {
      align-self: end;
    }
    .weapon {
      margin-top: -0.65rem;
      align-self: start;
      font-size: 0.7rem;
    }
    p,
    .stats,
    .progress {
      grid-column: 1/-1;
      margin: 0;
    }
    .stats {
      gap: 0.5rem 0.65rem;
      font-size: 0.67rem;
    }
    .threat {
      padding: 0.75rem;
    }
    .ui-btn.deploy {
      font-size: var(--fs-body);
      min-height: var(--tap);
    }
  }
  @media (max-height: 560px) and (min-width: 541px) {
    .loadout {
      display: grid;
      grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
      gap: 0.42rem 0.72rem;
      align-items: start;
    }
    .feature {
      grid-row: 1 / span 2;
      align-self: stretch;
      align-content: center;
      padding: 0.65rem;
      gap: 0.45rem;
    }
    .art {
      height: clamp(3.55rem, 18dvh, 5.25rem);
    }
    h3 {
      font-size: 1rem;
    }
    .weapon {
      margin-top: -0.32rem;
      font-size: 0.65rem;
    }
    .rail {
      margin: 0;
      align-self: end;
    }
    .thumb {
      min-height: clamp(2.62rem, 12dvh, 3.65rem);
      font-size: 0.62rem;
      padding: 0.12rem;
    }
    .mini {
      height: clamp(1.65rem, 7.3dvh, 2.1rem);
    }
    .threat {
      padding: 0.5rem;
    }
    .threat :global(.slider-row) {
      gap: 0.1rem;
    }
    p {
      font-size: 0.74rem;
    }
    .threat p {
      font-size: 0.68rem;
    }
  }
  @media (max-height: 695px) and (max-width: 540px), (max-height: 350px) {
    .art {
      height: 3.5rem;
    }
    .feature {
      gap: 0.5rem;
      padding: 0.5rem;
    }
    .weapon {
      margin-top: -0.36rem;
    }
    .rail {
      gap: 0.25rem;
    }
    .thumb {
      padding: 0;
      min-height: var(--tap);
      font-size: 0.62rem;
    }
    .mini {
      height: 1.65rem;
    }
    .threat {
      padding: 0.23rem 0.42rem;
    }
    .threat :global(.slider-row) {
      gap: 0.12rem;
    }
    .threat p {
      font-size: 0.67rem;
      line-height: 1.25;
    }
  }
</style>
