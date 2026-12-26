<script lang="ts">
  import { tick } from 'svelte';
  import { uiState } from '../../core/UIState.svelte';
  import { checkpointProfile } from '../../core/ProgressManager';
  import { isPortalEmbed } from '../../core/portal';
  import { storageAvailable } from '../../core/storage';
  import {
    MAX_BACKUP_BYTES,
    makeBackup,
    parseBackup,
    previousBackup,
    replaceProfile,
    type ProfileBackup,
  } from '../../core/profileBackup';

  const embedded = isPortalEmbed();
  const writable = !embedded && storageAvailable();
  const previous = writable ? previousBackup() : null;
  let file = $state<HTMLInputElement>();
  let cancelButton = $state<HTMLButtonElement>();
  let importButton = $state<HTMLButtonElement>();
  let candidate = $state.raw<ProfileBackup | null>(null);
  let notice = $state('');
  let reading = $state(false);
  let atMenu = $derived(uiState.gameState === 'MENU' && !uiState.isMultiplayer);

  function current() {
    return makeBackup({
      ...checkpointProfile(),
      credits: uiState.credits,
      ranks: uiState.permanentUpgrades,
    });
  }

  function download() {
    const backup = current();
    const data = JSON.stringify(backup, null, 2);
    if (!parseBackup(data)) {
      notice = 'Could not prepare a complete save. Your progress is unchanged.';
      return;
    }
    const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'geofighters-' + new Date(backup.savedAt).toISOString().slice(0, 10) + '.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    notice = 'Backup prepared. Keep the file somewhere private.';
  }

  async function preview(backup: ProfileBackup | null) {
    candidate = backup;
    notice = backup ? '' : 'Choose a valid GeoFighters save. Your progress is unchanged.';
    await tick();
    if (backup) cancelButton?.focus();
  }

  async function read() {
    if (!file) return;
    const selected = file.files?.[0];
    file.value = '';
    if (!selected) return;
    reading = true;
    try {
      await preview(selected.size <= MAX_BACKUP_BYTES ? parseBackup(await selected.text()) : null);
    } catch {
      notice = 'Could not open the file. Try another backup.';
    } finally {
      reading = false;
    }
  }

  async function cancel() {
    candidate = null;
    notice = '';
    await tick();
    importButton?.focus();
  }

  function restore() {
    if (!candidate || !atMenu || !writable || embedded) return;
    if (replaceProfile(candidate, current())) location.reload();
    else notice = 'Could not save to this device. Check browser storage and try again.';
  }
</script>

<section aria-label="Save data">
  <h3>Save data</h3>
  {#if embedded}
    <p>Progress is managed here in the game. Open the standalone game to use backup files.</p>
  {:else if !atMenu}
    <p>Finish your run and leave the lobby to transfer progress.</p>
  {:else if candidate}
    {@const stats = JSON.parse(candidate.data.geo_lifetime_stats)}
    <div class="preview">
      <strong
        >{candidate.data.geo_player_name || 'Pilot'} · {new Date(
          candidate.savedAt,
        ).toLocaleDateString()}</strong
      >
      <p>
        {stats.runs.toLocaleString()} runs · {Number(candidate.data.geo_credits).toLocaleString()} credits
        · {JSON.parse(candidate.data.geo_unlocked_achievements).length} unlocks
      </p>
      <p>
        Replace this device’s progress and reload? You can undo the profile change. Any saved solo
        run will be cleared.
      </p>
      <div class="actions">
        <button class="ui-btn ghost" bind:this={cancelButton} onclick={cancel}>Cancel</button>
        <button class="ui-btn primary" onclick={restore}>Replace save</button>
      </div>
    </div>
  {:else}
    <p>
      {writable
        ? 'Transfer your callsign, credits, unlocks and records. Device settings stay here.'
        : 'Only this session can hold progress. Export a backup before closing the game.'}
    </p>
    <div class="actions">
      <button class="ui-btn ghost" onclick={download}>Export save</button>
      <button
        class="ui-btn ghost"
        bind:this={importButton}
        disabled={!writable || reading}
        onclick={() => file?.click()}>{reading ? 'Reading…' : 'Import save'}</button
      >
      {#if previous}
        <button class="ui-btn ghost" disabled={reading} onclick={() => preview(previous)}
          >Previous save</button
        >
      {/if}
    </div>
    <input
      hidden
      type="file"
      accept=".json,application/json"
      aria-label="Choose a save file"
      bind:this={file}
      onchange={read}
    />
  {/if}
  <div role="status">{notice}</div>
</section>

<style>
  section {
    padding: 0.95rem 0 0;
  }
  h3 {
    font-size: var(--fs-label);
    font-weight: 700;
    margin: 0;
    color: var(--color-text-main);
  }
  p,
  [role='status'] {
    font-size: var(--fs-caption);
    line-height: 1.5;
    color: var(--color-text-dim);
    margin: 0.32rem 0 0;
  }
  .actions {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
    margin-top: 0.75rem;
  }
  .actions .ui-btn {
    flex: 1 1 auto;
    padding-inline: 0.7rem;
    font-size: var(--fs-caption);
    min-height: 44px;
  }
  .preview {
    margin-top: 0.5rem;
    padding: 0.65rem 0.8rem;
    background: var(--surface-sunken);
    border-radius: var(--r-md);
    overflow-wrap: anywhere;
  }
  strong {
    font-size: var(--fs-label);
  }
  [role='status']:empty {
    margin: 0;
  }
</style>
