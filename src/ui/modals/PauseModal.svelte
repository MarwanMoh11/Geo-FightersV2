<script lang="ts">
  import { saveAndQuit } from '../../core/soloRun';
  import { MAX_MODE, TEST_MODE } from '../../core/debug';
  import { tick } from 'svelte';
  import { uiState } from '../../core/UIState.svelte';
  import { setGameState } from '../../core/GameState';
  import { getProtocol } from '../../core/ProtocolRegistry';
  import { resetRun } from '../../core/runReset';
  import { playMenuClick } from '../../core/audio';
  import { haptics } from '../../core/haptics';
  import Modal from '../Modal.svelte';
  import Icon from '../Icon.svelte';
  import RunStats from './RunStats.svelte';
  import QuestLog from './QuestLog.svelte';
  import './run-dialog.css';

  let saveFailed = $state(false);
  let canSave = $derived(!uiState.isMultiplayer && !uiState.isDailyRun && !MAX_MODE && !TEST_MODE);
  function park() {
    if (!open || !canSave) return;
    playMenuClick();
    haptics.select();
    saveFailed = !saveAndQuit();
  }
  let confirmQuit = $state(false);
  let keepButton = $state<HTMLButtonElement>();
  let party = $derived(uiState.isMultiplayer);
  let protocol = $derived(getProtocol(uiState.activeProtocolId));
  let open = $derived(
    uiState.gameState === 'PAUSED' &&
      !uiState.showSettings &&
      !uiState.showGrimoire &&
      !uiState.showHowTo &&
      !uiState.showUpgrade &&
      !uiState.showChestCeremony &&
      !uiState.showProtocolChoice &&
      !uiState.networkRecovery,
  );
  let mode = $derived(
    party
      ? 'Co-op · Room ' + uiState.roomCode
      : uiState.isDailyRun
        ? 'Daily run'
        : uiState.endlessMode
          ? 'Endless'
          : 'Survival',
  );

  $effect(() => {
    if (!open) confirmQuit = saveFailed = false;
  });

  function resume() {
    if (open) setGameState('PLAYING');
  }

  function view(screen: 'showSettings' | 'showHowTo' | 'showGrimoire') {
    if (!open) return;
    playMenuClick();
    uiState[screen] = true;
  }

  async function askToQuit() {
    playMenuClick();
    confirmQuit = true;
    await tick();
    keepButton?.focus();
  }

  function backToMenu() {
    if (!open || !confirmQuit) return;
    playMenuClick();
    haptics.select();
    resetRun();
  }
</script>

<Modal
  {open}
  class="run-dialog pause-dialog"
  eyebrow={mode}
  title={confirmQuit ? (party ? 'Leave party?' : 'Quit run?') : party ? 'Run menu' : 'Paused'}
  size="md"
  tone={confirmQuit ? 'pink' : 'cyan'}
  backdropClose
  onclose={resume}
>
  <div class="pause-body">
    {#if confirmQuit}
      <p class="warning" role="alert">
        <Icon name="warn" />
        {party
          ? 'Leaving the party ends your run. You’ll lose unbanked credits.'
          : uiState.isDailyRun
            ? 'You’ll lose unbanked credits and today’s attempt.'
            : 'You’ll lose this run’s checkpoint, upgrades and unbanked credits.'}
      </p>
    {:else}
      {#if party}
        <p class="live">
          <Icon name="signal" />Your party is still playing. Your menu shield recharges in combat.
        </p>
      {/if}
      <RunStats />
      {#if protocol}
        <div class="protocol">
          <Icon name="chip" />
          <div><strong>{protocol.name}</strong> <span>{protocol.description}</span></div>
        </div>
      {/if}
      <div class="actions" class:saveable={canSave}>
        <button class="ui-btn" onclick={() => view('showGrimoire')}>
          <Icon name="tree" /> Evolutions
        </button>
        <button class="ui-btn" onclick={() => view('showHowTo')}>
          <Icon name="help" /> How to play
        </button>
        <button class="ui-btn" onclick={() => view('showSettings')}>
          <Icon name="settings" /> Settings
        </button>
        {#if canSave}
          <button class="ui-btn" onclick={park}><Icon name="download" /> Save and quit</button>
        {/if}
      </div>
      {#if saveFailed}<p class="warning" role="alert">
          Couldn’t save to this device. Your run is still paused.
        </p>{/if}
      <QuestLog />
    {/if}
  </div>
  {#snippet footer()}
    {#if confirmQuit}
      <button class="ui-btn danger" onclick={backToMenu}
        >{party ? 'Leave party' : 'Quit run'}</button
      >
      <button class="ui-btn primary lg" bind:this={keepButton} onclick={resume}>Keep playing</button
      >
    {:else}
      <button class="ui-btn ghost" onclick={askToQuit}>{party ? 'Leave party' : 'Quit run'}</button>
      <button class="ui-btn primary lg" onclick={resume}>
        <Icon name="play" />{party ? 'Back to run' : 'Resume'}
        <kbd class="kbd" class:pointer-only={!uiState.usingGamepad} aria-hidden="true"
          >{uiState.usingGamepad ? 'Start' : 'Esc'}</kbd
        >
      </button>
    {/if}
  {/snippet}
</Modal>

<style>
  .pause-body {
    display: grid;
    gap: 0.85rem;
    color: var(--color-text-main);
  }
  p {
    margin: 0;
  }
  .warning,
  .live,
  .protocol {
    display: flex;
    align-items: center;
    gap: 0.68rem;
    font: 600 0.88rem/1.4 var(--font-body);
  }
  .warning {
    padding-block: 0.5rem;
  }
  .warning :global(svg) {
    color: #ff8dac;
    font-size: 1.65em;
  }
  .live {
    color: #ffda82;
  }
  .live :global(svg) {
    font-size: 1.22em;
  }
  .protocol {
    padding: 0.3rem 0.5rem;
  }
  .protocol :global(svg) {
    font-size: 1.7rem;
    color: #70eaff;
  }
  .protocol strong {
    display: block;
    font-size: 0.81rem;
    letter-spacing: 0.055em;
  }
  .protocol span {
    color: #c6d4e9;
    font-size: 0.84rem;
    font-weight: 550;
  }
  .actions {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.54rem;
  }
  .actions.saveable {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .actions.saveable .ui-btn {
    flex-direction: row;
    min-height: 2.85rem;
  }
  .actions.saveable .ui-btn :global(svg) {
    font-size: 1.15em;
  }
  .actions .ui-btn {
    flex-direction: column;
    min-height: 4.7rem;
    gap: 0.39rem;
    padding-inline: 0.15rem;
  }
  .actions .ui-btn :global(svg) {
    font-size: 1.52em;
    color: #9cc8ff;
  }
  .ui-btn.primary {
    flex: 1.75;
  }
  @media (max-width: 540px) {
    .actions .ui-btn {
      font-size: 0.79rem;
    }
    .protocol {
      padding: 0;
    }
    .live,
    .warning {
      font-size: 0.82rem;
    }
  }
  @media (max-width: 360px) {
    .actions .ui-btn {
      font-size: 0.71rem;
    }
    .actions {
      gap: 0.4rem;
    }
    .ui-btn.primary {
      flex: 1.35;
    }
  }
  @media (max-height: 490px) and (min-width: 541px) {
    .pause-body {
      gap: 0.54rem;
    }
    .actions .ui-btn {
      flex-direction: row;
      min-height: var(--tap);
      font-size: 0.8rem;
    }
    .protocol {
      padding: 0;
    }
    .protocol strong,
    .protocol span,
    .live {
      font-size: 0.78rem;
    }
    .protocol strong {
      margin-right: 0.32rem;
      display: inline;
    }
    .protocol :global(svg) {
      font-size: 1.12rem;
    }
  }
</style>
