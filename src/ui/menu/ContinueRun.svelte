<script lang="ts">
  import { tick } from 'svelte';
  import type { savedSolo } from '../../core/soloRun';
  import Modal from '../Modal.svelte';
  import Icon from '../Icon.svelte';

  let {
    slot,
    onchoose,
    onclose,
  }: {
    slot: NonNullable<ReturnType<typeof savedSolo>>;
    onchoose: (resume: boolean) => void;
    onclose: () => void;
  } = $props();
  let replacing = $state(false);
  let safe = $state<HTMLButtonElement>();
  async function change(value: boolean) {
    replacing = value;
    await tick();
    safe?.focus();
  }
  const savedAt = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
</script>

<Modal
  class="saved-run"
  size="sm"
  tone={replacing ? 'pink' : 'cyan'}
  title={replacing ? 'Replace this run?' : 'Continue your run?'}
  eyebrow={slot.endless ? 'Endless · This device' : 'Solo · This device'}
  onclose={() => (replacing ? change(false) : onclose())}
>
  <div class="preview">
    <div class="head">
      <strong>{slot.fighter}</strong><span>{slot.arena} · Corruption {slot.corruption}</span>
    </div>
    <dl class="tnum">
      <div>
        <dt>Time</dt>
        <dd>{Math.floor(slot.time / 60)}:{String(Math.floor(slot.time % 60)).padStart(2, '0')}</dd>
      </div>
      <div>
        <dt>Level</dt>
        <dd>{slot.level}</dd>
      </div>
      <div>
        <dt>Health</dt>
        <dd>{slot.health}/{slot.maxHealth}</dd>
      </div>
    </dl>
    <p>
      {replacing
        ? 'A new run will replace this checkpoint and its unbanked credits.'
        : 'Saved ' +
          savedAt.format(slot.savedAt) +
          '. Continuing moves this run here from any other tab.'}
    </p>
  </div>
  {#snippet footer()}
    {#if replacing}
      <button class="ui-btn danger" onclick={() => onchoose(false)}>Replace run</button>
      <button class="ui-btn primary" bind:this={safe} onclick={() => change(false)}>Go back</button>
    {:else}
      <button class="ui-btn ghost" onclick={() => change(true)}>New run</button>
      <button class="ui-btn primary" bind:this={safe} onclick={() => onchoose(true)}
        ><Icon name="play" /> Resume run</button
      >
    {/if}
  {/snippet}
</Modal>

<style>
  .preview {
    display: grid;
    gap: 0.95rem;
  }
  .head {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0.42rem 0.8rem;
  }
  .head strong {
    font: 800 1.12rem/1.2 var(--font-heading);
    color: #85f2ff;
  }
  .head span {
    color: #d8e6f8;
    font: 650 0.85rem/1.35 var(--font-body);
  }
  dl {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    border: 1px solid var(--color-border);
    background: #061129a6;
    border-radius: 0.7rem;
    margin: 0;
    padding: 0.65rem 0;
    text-align: center;
  }
  dl div + div {
    border-left: 1px solid var(--color-border);
  }
  dt {
    font: 650 0.77rem/1.3 var(--font-body);
    color: #b8cdea;
  }
  dd {
    margin: 0.2rem 0 0;
    color: #fafbff;
    font: 800 clamp(0.95rem, 4.1vw, 1.15rem)/1.25 var(--font-mono);
  }
  p {
    margin: 0;
    font: 500 0.87rem/1.5 var(--font-body);
    color: #cadcf5;
  }
  .ui-btn {
    padding-inline: 0.48rem;
  }
  @media (max-width: 360px) {
    .ui-btn {
      font-size: 0.8rem;
    }
  }
</style>
