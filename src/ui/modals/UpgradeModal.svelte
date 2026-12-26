<script lang="ts">
  import { tick } from 'svelte';
  import { uiState } from '../../core/UIState.svelte';
  import { getUpgradeAssist, onSettingsChange, setSetting } from '../../core/SettingsManager';
  import {
    selectUpgrade,
    rerollUpgradeChoices,
    banishUpgradeOption,
    skipUpgradeChoice,
    resetUpgradeState,
    type UpgradeOption,
  } from '../../systems/UpgradeSystem';
  import { WEAPONS } from '../../core/WeaponRegistry';
  import { PASSIVES } from '../../core/PassiveRegistry';
  import { playUpgradeSelect, playMenuClick } from '../../core/audio';
  import { haptics } from '../../core/haptics';
  import Modal from '../Modal.svelte';
  import Icon from '../Icon.svelte';
  import RewardGlyph from './RewardGlyph.svelte';
  import { choiceKeys } from './choiceKeys';
  import './run-dialog.css';

  let grid = $state<HTMLDivElement>();
  let selected = $state.raw<UpgradeOption | null>(null);
  let selectedId = $derived(selected?.id ?? '');
  let choices = $derived(uiState.upgradeChoices);
  let open = $derived(
    uiState.showUpgrade &&
      !uiState.showChestCeremony &&
      !uiState.showProtocolChoice &&
      !uiState.exploitTutorial &&
      !uiState.networkRecovery,
  );
  let allowRoll = $derived(uiState.runRerolls > 0 || uiState.permanentUpgrades.rerolls > 0);
  let allowSkip = $derived(uiState.runSkips > 0 || uiState.permanentUpgrades.skips > 0);
  let allowBanish = $derived(uiState.runBanishes > 0 || uiState.permanentUpgrades.banishes > 0);
  let hasControls = $derived(allowRoll || allowSkip || allowBanish);
  const assistHint = $props.id();
  let assist = $state(getUpgradeAssist());
  let epic = $derived(choices.some((option) => option.rarity === 'epic'));
  const colors = { common: '#c0d0ea', uncommon: '#5eebbd', rare: '#54e6ff', epic: '#cf9cff' };
  const kinds = {
    weapon_new: 'New weapon',
    weapon_level: 'Weapon',
    passive_new: 'New passive',
    passive_level: 'Passive',
    health: 'Heal',
  };

  $effect(() => {
    if (!open) return;
    haptics.levelUp();
    assist = getUpgradeAssist();
    return onSettingsChange((settings) => (assist = settings.upgradeAssist));
  });

  // Only the next draft reads this preference. Never spend or replace a
  // pending card, or downgrade a pilot who selected All in Settings.
  function toggleAssist() {
    const current = getUpgradeAssist();
    if (!open || selectedId || current === 'all') return;
    playMenuClick();
    haptics.select();
    setSetting('upgradeAssist', current === 'manual' ? 'owned' : 'manual');
  }

  // Keep a short feedback beat, but never commit to a new run, another
  // roll or a replaced set of choices when the user has already left.
  $effect(() => {
    const option = selected;
    if (!option) return;
    if (!open || !choices.includes(option)) {
      selected = null;
      return;
    }
    const timer = setTimeout(() => {
      selected = null;
      if (open && choices.includes(option)) {
        selectUpgrade(option);
        restoreFocus();
      }
    }, 120);
    return () => clearTimeout(timer);
  });

  // A roll may remove the focused card, or spend the last use of an
  // action. In either case keep the next keypress inside this dialog.
  async function restoreFocus() {
    await tick();
    if (!open || !grid) return;
    const active = document.activeElement;
    // Chromium can leave focus on a just-disabled button until the next
    // paint, then move it to the document body.
    if (active === document.body || active?.matches(':disabled'))
      grid.querySelector<HTMLButtonElement>('[data-choice]:enabled')?.focus();
  }

  function choose(option: UpgradeOption) {
    if (!open || selectedId || !choices.includes(option)) return;
    playUpgradeSelect();
    haptics.select();
    selected = option;
  }

  function useAction(fn: () => void) {
    if (!open || selectedId) return;
    playMenuClick();
    fn();
    restoreFocus();
  }

  function extra(option: UpgradeOption) {
    if (option.type.startsWith('passive')) {
      const match = uiState.weaponSlots.find(
        (w) => WEAPONS[w.weaponId]?.evolutionRequires === option.id,
      );
      if (match) return 'Pairs with ' + WEAPONS[match.weaponId].name;
    } else if (option.type.startsWith('weapon')) {
      const partner = WEAPONS[option.id]?.evolutionRequires;
      if (partner && uiState.passiveSlots.some((slot) => slot.passiveId === partner))
        return 'Pairs with ' + (PASSIVES[partner]?.name ?? partner);
    }
    return '';
  }
</script>

<svelte:window onkeydown={(event) => open && !selectedId && choiceKeys(event, grid)} />
<Modal
  {open}
  class="run-dialog upgrade-dialog"
  eyebrow="Level {uiState.level}"
  title="Choose an upgrade"
  subtitle={uiState.usingGamepad && choices.length && (hasControls || assist !== 'all')
    ? 'D-pad to browse · A to choose · LB/RB for more actions'
    : ''}
  size="lg"
  tone={epic ? 'pink' : 'cyan'}
  dismissible={false}
>
  {#if choices.length}
    <div
      class="choice-grid"
      class:single={choices.length === 1}
      bind:this={grid}
      aria-busy={!!selectedId}
    >
      {#each choices as option, i (option.id)}
        {@const rarity = option.rarity ?? 'common'}
        {@const note = extra(option)}
        {@const canBanish = uiState.runBanishes > 0 && option.type !== 'health'}
        <div class="card-wrap" class:can-banish={canBanish} style:--tint={colors[rarity]}>
          <button
            class="card choice-card"
            data-choice
            aria-keyshortcuts={String(i + 1)}
            class:selected={selectedId === option.id}
            disabled={!!selectedId}
            onclick={() => choose(option)}
          >
            <span class="icon"><RewardGlyph name={option.name} /></span>
            <span class="choice-copy">
              <span class="tags">
                <span class="rarity-tag">{rarity}</span>
                <span>{kinds[option.type]}</span>
              </span>
              <span class="choice-name">{option.name}</span>
              {#if option.nextLevel}
                <span class="level-step tnum"
                  >Lv {option.currentLevel} <Icon name="arrow" /> {option.nextLevel}</span
                >
              {/if}
              <span class="choice-desc">{option.description}</span>
              {#if note}
                <span class="pair-tag"><Icon name="tree" /> {note}</span>
              {/if}
            </span>
            {#if !uiState.usingGamepad}
              <kbd class="hotkey kbd pointer-only" aria-hidden="true">{i + 1}</kbd>
            {/if}
          </button>
          {#if canBanish}
            <button
              class="banish"
              title="Banish {option.name} from this run"
              aria-label="Banish {option.name} from this run"
              disabled={!!selectedId}
              onclick={() => useAction(() => banishUpgradeOption(option.id))}
              ><Icon name="banish" /> <span>Banish</span></button
            >
          {/if}
        </div>
      {/each}
    </div>
  {:else}
    <div class="empty-choice" role="status">
      No upgrades available.
      <button class="ui-btn primary" onclick={() => useAction(resetUpgradeState)}>Resume run</button
      >
    </div>
  {/if}
  {#snippet footer()}
    {#if choices.length}
      <div class="upgrade-footer">
        {#if hasControls}
          <div class="foot-row">
            {#if allowRoll}
              <button
                class="ui-btn reroll"
                disabled={!!selectedId || uiState.runRerolls <= 0}
                onclick={() => useAction(rerollUpgradeChoices)}
              >
                <Icon name="reroll" /> Reroll <span class="tnum">×{uiState.runRerolls}</span>
              </button>
            {/if}
            {#if allowSkip}
              <button
                class="ui-btn skip"
                disabled={!!selectedId || uiState.runSkips <= 0}
                onclick={() => useAction(skipUpgradeChoice)}
              >
                <Icon name="skip" /> Skip <span class="tnum">×{uiState.runSkips}</span>
              </button>
            {/if}
            {#if allowBanish}
              <span class="banish-count"
                ><Icon name="banish" /> Banish
                <span class="tnum">×{uiState.runBanishes}</span></span
              >
            {/if}
          </div>
        {:else if uiState.usingGamepad}
          {#if assist === 'all'}<span class="hint">D-pad to browse · A to choose</span>{/if}
        {:else}
          <span class="hint pointer-only">Arrow keys to browse · Enter to choose</span>
          <span class="hint touch-only">Tap an upgrade to equip it.</span>
        {/if}
        {#if assist !== 'all'}
          <button
            type="button"
            class="assist"
            role="switch"
            aria-label="Auto-level owned gear"
            aria-checked={assist === 'owned'}
            aria-describedby={assistHint}
            disabled={!!selectedId}
            onclick={toggleAssist}
          >
            <span class="assist-copy">
              <strong>Auto-level owned gear</strong>
              <small id={assistHint}
                >From next level · {assist === 'owned'
                  ? 'Turn off in Settings'
                  : 'You pick new gear'}</small
              >
            </span>
            <span class="track" aria-hidden="true"></span>
          </button>
        {/if}
      </div>
    {/if}
  {/snippet}
</Modal>

<style>
  .card-wrap {
    position: relative;
    min-width: 0;
    display: flex;
  }
  .choice-card {
    flex: 1;
  }
  .card-wrap.can-banish .choice-card {
    padding-bottom: 3.7rem;
  }
  .choice-card:disabled {
    cursor: default;
    opacity: 0.55;
  }
  .choice-card.selected {
    opacity: 1;
    border-color: var(--tint);
    box-shadow:
      inset 0 0 0 1px var(--tint),
      inset 0 0 48px color-mix(in srgb, var(--tint) 27%, transparent);
  }
  .icon {
    font-size: 3.55rem;
  }
  .hotkey {
    position: absolute;
    top: 1rem;
    right: 1rem;
  }
  .tags {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0.22rem 0.54rem;
    color: #cad9ea;
    font: 700 0.72rem/1.2 var(--font-body);
  }
  .rarity-tag {
    font: 800 0.72rem/1.2 var(--font-mono);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--tint);
  }
  .level-step {
    font-size: 0.84rem;
    font-weight: 800;
    color: var(--tint);
    display: flex;
    gap: 0.27rem;
    align-items: center;
  }
  .pair-tag {
    display: flex;
    gap: 0.4rem;
    font: 700 0.82rem/1.32 var(--font-body);
    color: #ffdc80;
  }
  .pair-tag :global(svg) {
    font-size: 1.32em;
  }
  .banish {
    position: absolute;
    bottom: 0.45rem;
    right: 0.52rem;
    min-width: var(--tap);
    min-height: var(--tap);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.44rem;
    padding: 0.5rem 0.68rem;
    color: #ffb3c9;
    background: #160d21a3;
    border: 1px solid #b8779d70;
    border-radius: 0.6rem;
    font: 700 0.76rem/1 var(--font-body);
    cursor: pointer;
  }
  .banish:enabled:hover,
  .banish:focus-visible {
    background: #482137;
    border-color: #ff89ad;
  }
  .banish :global(svg),
  .banish-count :global(svg) {
    font-size: 1.3em;
  }
  .upgrade-footer {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 1rem;
  }
  .assist {
    margin-left: auto;
    min-height: var(--tap);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0 0.32rem;
    border: none;
    border-radius: 0.52rem;
    background: transparent;
    color: #eef7ff;
    text-align: left;
    font: 700 0.87rem/1.22 var(--font-body);
    cursor: pointer;
    touch-action: manipulation;
  }
  .assist:enabled:hover,
  .assist:focus-visible {
    background: #64d6ff12;
  }
  .assist:disabled {
    cursor: default;
    opacity: 0.58;
  }
  .assist-copy {
    display: grid;
    gap: 0.15rem;
  }
  .assist small {
    font: 500 0.74rem/1.2 var(--font-body);
    color: #b6cbea;
  }
  .track {
    flex: none;
    width: 42px;
    padding: 3px;
    background: #1c2c46;
    border: 1px solid #7589a6;
    border-radius: 20px;
  }
  .track::before {
    content: '';
    display: block;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: #e7efff;
  }
  .assist[aria-checked='true'] {
    color: #78efff;
  }
  .assist[aria-checked='true'] .track {
    background: #4beaff;
    border-color: #8cf4ff;
  }
  .assist[aria-checked='true'] .track::before {
    margin-left: auto;
    background: #07182b;
  }
  .foot-row,
  .banish-count {
    display: flex;
    align-items: center;
    gap: 0.52rem;
    font-size: 0.85rem;
    font-weight: 700;
  }
  .foot-row {
    flex: 1;
  }
  .foot-row .ui-btn {
    flex: 0 1 auto;
  }
  .banish-count {
    margin-right: auto;
    color: #ffadbc;
  }
  .reroll {
    color: #76ebff;
    border-color: #6cdaff7a;
  }
  .hint {
    color: var(--color-text-dim);
    margin: auto;
    font-size: 0.83rem;
  }
  .single .choice-card {
    grid-template-columns: auto 1fr;
    align-items: center;
    gap: 1rem;
  }
  .single .card-wrap.can-banish .choice-card {
    padding-block: 1rem;
    padding-right: 7rem;
  }
  @media (max-width: 700px) and (min-height: 491px), (max-width: 540px) {
    .icon {
      font-size: 2.94rem;
    }
    .tags,
    .rarity-tag {
      font-size: 0.67rem;
    }
    .tags {
      gap: 0.13rem 0.38rem;
    }
    .card-wrap.can-banish .choice-card,
    .single .card-wrap.can-banish .choice-card {
      padding-block: 0.75rem;
      padding-right: 3.62rem;
    }
    .single .choice-card {
      gap: 0.78rem;
    }
    .banish {
      top: 50%;
      bottom: auto;
      right: 0.38rem;
      transform: translateY(-50%);
      font-size: 0.9rem;
    }
    .banish span,
    .hotkey {
      display: none;
    }
    .level-step,
    .pair-tag {
      font-size: 0.75rem;
    }
  }
  @media (max-width: 365px) {
    .icon {
      font-size: 2.12rem;
    }
  }
  @media (max-height: 490px) and (min-width: 541px) {
    .icon {
      font-size: 2.18rem;
    }
    .hotkey {
      top: 0.6rem;
      right: 0.7rem;
    }
    .level-step,
    .pair-tag {
      font-size: 0.73rem;
    }
    .tags,
    .rarity-tag {
      font-size: 0.64rem;
    }
    .tags {
      gap: 0.16rem 0.35rem;
    }
    .card-wrap.can-banish .choice-card {
      padding-bottom: 3.25rem;
    }
    .banish {
      bottom: 0.24rem;
      right: 0.4rem;
      font-size: 0.72rem;
      padding-block: 0.3rem;
    }
  }

  @media (max-width: 365px) {
    .choice-grid {
      gap: 0.45rem;
    }
    .card-wrap.can-banish .choice-card {
      padding-block: 0.51rem;
    }
    .choice-copy {
      gap: 0.25rem;
    }
  }
  @media (max-height: 365px) and (min-width: 541px) {
    .card-wrap.can-banish .choice-card,
    .choice-card {
      padding-block: 0.44rem;
      grid-template-columns: auto minmax(0, 1fr);
      gap: 0.23rem 0.45rem;
      align-items: center;
    }
    .choice-copy {
      display: contents;
    }
    .choice-copy > :not(.tags) {
      grid-column: 1/-1;
    }
    .tags {
      display: grid;
      width: 100%;
      font-size: 0.61rem;
    }
    .can-banish .tags {
      padding-right: 2rem;
    }
    .rarity-tag {
      font-size: 0.61rem;
    }
    .banish {
      top: 2px;
      right: 2px;
      bottom: auto;
      font-size: 0.9rem;
    }
    .banish span,
    .hotkey {
      display: none;
    }
    .icon {
      font-size: 1.9rem;
    }
    .choice-name {
      font-size: 0.8rem;
      text-wrap: wrap;
    }
    .choice-desc {
      font-size: 0.74rem;
      line-height: 1.25;
    }
    .pair-tag {
      font-size: 0.68rem;
    }
  }
  @media (max-width: 720px), (max-height: 490px) {
    .upgrade-footer,
    .assist {
      gap: 0.5rem;
    }
    .assist {
      font-size: 0.8rem;
    }
    .assist small {
      font-size: 0.7rem;
    }
    .foot-row .ui-btn,
    .banish-count {
      font-size: 0.75rem;
      gap: 0.3rem;
    }
    .foot-row .ui-btn {
      padding-inline: 0.47rem;
    }
    .foot-row {
      gap: 0.34rem;
    }
    .hint {
      font-size: 0.76rem;
    }
  }
  @media (max-width: 625px) {
    .foot-row .ui-btn :global(svg),
    .banish-count :global(svg) {
      display: none;
    }
  }
  @media (max-width: 540px) {
    .upgrade-footer {
      flex-direction: column;
      gap: 0.22rem;
    }
    .upgrade-footer:has(.assist) .hint {
      display: none;
    }
    .assist,
    .foot-row {
      width: 100%;
    }
    .banish-count {
      margin-left: auto;
      margin-right: 0;
    }
    :global(.modal-root.upgrade-dialog .foot) {
      padding-block: 0.3rem max(0.3rem, var(--safe-bottom));
    }
    :global(.modal-root.upgrade-dialog .grab) {
      display: none;
    }
    :global(.modal-root.upgrade-dialog .head),
    :global(.modal-root.upgrade-dialog .body) {
      padding-block: 0.54rem;
    }
  }
</style>
