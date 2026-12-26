<script lang="ts">
  import { tick } from 'svelte';
  import { chooseSolo, savedSolo } from '../core/soloRun';
  import { SOLO_KEY } from '../core/soloCheckpoint';
  import ContinueRun from './menu/ContinueRun.svelte';
  import { uiState, saveLocal, showToast } from '../core/UIState.svelte';
  import { setGameState } from '../core/GameState';
  import { resumeAudioContext, playMenuClick } from '../core/audio';
  import { promptInstall } from '../core/pwa';
  import { haptics } from '../core/haptics';
  import { CHARACTERS, getCharacter } from '../core/CharacterRegistry';
  import { getLifetimeStats, isCharacterUnlocked } from '../core/ProgressManager';
  import {
    getDailyConfig,
    getDailyState,
    isDailyAvailable,
    beginDailyRun,
  } from '../core/DailyManager';
  import Icon from './Icon.svelte';
  import ArenaSelect from './menu/ArenaSelect.svelte';
  import ArenaBackdrop from './menu/ArenaBackdrop.svelte';
  import Hangar from './menu/Hangar.svelte';
  import FighterRoster from './menu/FighterRoster.svelte';
  import UpgradeShop from './menu/UpgradeShop.svelte';
  import PartyLobby from './menu/PartyLobby.svelte';

  let checkpoint = $state.raw<ReturnType<typeof savedSolo>>(null);
  let newFighter = $state<string>();
  let panel = $state<'saved' | 'none' | 'roster' | 'shop' | 'party' | 'arena'>('none');
  let actions = $state<HTMLDivElement>();
  let coopButton = $state<HTMLButtonElement>();
  let inParty = $derived(
    panel === 'party' || uiState.networkStatus !== 'disconnected' || !!uiState.networkError,
  );
  let modalOpen = $derived(
    panel === 'saved' ||
      panel === 'arena' ||
      panel === 'roster' ||
      panel === 'shop' ||
      uiState.showSettings ||
      uiState.showRecords ||
      uiState.showGrimoire ||
      uiState.showHowTo,
  );
  // Making the background inert blurs the trigger before the dialog mounts.
  // Remember it before rendering so Escape returns to the same action.
  let trigger: HTMLElement | null = null;
  $effect.pre(() => {
    if (modalOpen && actions?.contains(document.activeElement))
      trigger = document.activeElement as HTMLElement;
  });
  $effect(() => {
    if (!modalOpen && trigger) {
      trigger.focus({ preventScroll: true });
      trigger = null;
    }
  });
  // Direct invites can enter this screen without pressing the party button.
  // Stay here through a failed join so the player can edit the code and retry.
  $effect(() => {
    if (
      uiState.gameState === 'MENU' &&
      (uiState.networkError || uiState.networkStatus !== 'disconnected')
    )
      panel = 'party';
  });
  let selected = $derived(getCharacter(uiState.selectedCharacter));
  let profile = $state(readProfile());

  const mmss = (seconds: number) =>
    `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

  function readProfile() {
    return {
      daily: getDailyState(),
      config: getDailyConfig(),
      best: getLifetimeStats().bestTime,
      unlocked: CHARACTERS.filter((c) => isCharacterUnlocked(c.id)).length,
    };
  }

  // Lifetime stats live outside Svelte. Refresh on every return to the menu,
  // and at the UTC rollover for someone leaving the title open overnight.
  $effect(() => {
    if (uiState.gameState !== 'MENU') {
      panel = 'none';
      return;
    }
    checkpoint = savedSolo();
    function refreshSlot(event: StorageEvent) {
      if ((event.key === null || event.key === SOLO_KEY) && panel !== 'saved')
        checkpoint = savedSolo();
    }
    window.addEventListener('storage', refreshSlot);
    let timer: ReturnType<typeof setTimeout>;
    function refresh() {
      profile = readProfile();
      const midnight = new Date();
      midnight.setUTCHours(24, 0, 0, 0);
      timer = setTimeout(refresh, Math.max(1, midnight.getTime() - Date.now()));
    }
    refresh();
    return () => {
      clearTimeout(timer);
      window.removeEventListener('storage', refreshSlot);
    };
  });

  function feedback() {
    playMenuClick();
    haptics.select();
  }

  function startRun(mode: 'solo' | 'daily' | 'roster', fighter?: string) {
    if (!uiState.engineReady || uiState.gameState !== 'MENU' || inParty) return;
    if (mode !== 'daily') {
      checkpoint = savedSolo();
      if (checkpoint) {
        feedback();
        newFighter = fighter;
        panel = 'saved';
        return;
      }
    }
    if (mode === 'daily') {
      if (!isDailyAvailable()) {
        profile = readProfile();
        showToast('Daily run complete. Next challenge at 00:00 UTC.');
        return;
      }
      beginDailyRun();
    } else if (mode === 'roster' && fighter) {
      if (!isCharacterUnlocked(fighter)) return;
      uiState.selectedCharacter = fighter;
      saveLocal('geo_selected_character', JSON.stringify(fighter));
    }
    feedback();
    void resumeAudioContext();
    uiState.isMultiplayer = false;
    uiState.isHost = false;
    setGameState('PLAYING');
  }

  function decide(resume: boolean) {
    if (!checkpoint || !chooseSolo(checkpoint.token, resume)) {
      checkpoint = savedSolo();
      panel = 'none';
      showToast('This save has changed. Check the current run and try again.');
      return;
    }
    panel = 'none';
    checkpoint = null;
    if (resume) {
      feedback();
      void resumeAudioContext();
    } else startRun(newFighter ? 'roster' : 'solo', newFighter);
  }

  function openPanel(next: 'party' | 'roster' | 'shop' | 'arena') {
    feedback();
    panel = next;
  }

  async function closeParty() {
    panel = 'none';
    await tick();
    coopButton?.focus({ preventScroll: true });
  }

  function onKeyDown(event: KeyboardEvent) {
    if (
      uiState.gameState !== 'MENU' ||
      modalOpen ||
      inParty ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.defaultPrevented
    )
      return;

    // Enter can start a fresh run without a preparatory click or Tab. Once a
    // control has focus, leave native Enter/Space activation entirely alone.
    if (event.key === 'Enter' && event.target === document.body && !event.repeat) {
      event.preventDefault();
      startRun('solo');
      return;
    }
    if (!event.key.startsWith('Arrow') || !actions) return;
    const rows = Array.from(actions.querySelectorAll('[data-row]'))
      .map((row) => Array.from(row.querySelectorAll<HTMLButtonElement>('button:enabled')))
      .filter((row) => row.length);
    if (!rows.length) return;
    const focus = document.activeElement as HTMLButtonElement;
    let y = rows.findIndex((row) => row.includes(focus));
    let x = rows[y]?.indexOf(focus) ?? 0;
    if (y === -1) y = 0;
    else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      y = (y + (event.key === 'ArrowUp' ? -1 : 1) + rows.length) % rows.length;
      x = Math.min(x, rows[y].length - 1);
    } else {
      x = (x + (event.key === 'ArrowLeft' ? -1 : 1) + rows[y].length) % rows[y].length;
    }
    event.preventDefault();
    rows[y][x].focus();
    if (focus !== rows[y][x]) playMenuClick();
  }
</script>

<svelte:window onkeydown={onKeyDown} />

<div id="main-menu" class:hidden={uiState.gameState !== 'MENU'}>
  {#if uiState.gameState === 'MENU'}
    <ArenaBackdrop />
    <div
      class="menu-viewport menu-scroll"
      class:party={inParty}
      class:lobby={uiState.networkStatus === 'in_lobby'}
      inert={modalOpen}
    >
      <div class="menu-content">
        <header class="brand">
          <h1 aria-label="Geo Fighters">
            <span class="geo">GEO</span>
            <span class="fighters">FIGHTERS</span>
          </h1>
          <p class="tagline">Survive the horde</p>
          <div class="hero"><Hangar fighter={selected} /></div>
          <div class="fighter-name">
            <span>{selected.name}</span>
            <span class="weapon">{selected.weaponName}</span>
          </div>
        </header>

        {#if inParty}
          <PartyLobby onback={closeParty} />
        {:else}
          <div class="menu-actions" bind:this={actions}>
            <div class="status-strip tnum" data-row>
              <span class="credits"
                ><Icon name="coin" />{uiState.credits.toLocaleString('en-US')}
                <span>credits</span></span
              >
              <button
                class="arena-button"
                aria-label="Choose arena, {uiState.arenaId === 'data_core'
                  ? 'Data Core'
                  : 'The Pit'}"
                onclick={() => openPanel('arena')}
                ><Icon name="globe" />{uiState.arenaId === 'data_core'
                  ? 'Data Core'
                  : 'The Pit'}<Icon name="chevron" /></button
              >
              <span><Icon name="timer" />Best <span>{mmss(profile.best)}</span></span>
            </div>

            <div data-row>
              <button
                class="mode play-cta"
                disabled={!uiState.engineReady}
                onclick={() => startRun('solo')}
              >
                <span class="glyph"><Icon name="play" /></span>
                <span class="mode-label">
                  <strong>{checkpoint ? 'Continue' : 'Play'}</strong>
                  <span
                    >{uiState.engineReady
                      ? checkpoint
                        ? checkpoint.fighter +
                          ' · ' +
                          mmss(checkpoint.time) +
                          ' · Lv ' +
                          checkpoint.level
                        : `${selected.name} · Corruption ${uiState.corruption}`
                      : 'Preparing arena…'}</span
                  >
                </span>
                <span class="stripes" aria-hidden="true"></span>
              </button>
            </div>

            <div data-row>
              <button class="mode coop" onclick={() => openPanel('party')} bind:this={coopButton}>
                <span class="glyph"><Icon name="friends" /></span>
                <span class="mode-label">
                  <strong>Play with friends</strong>
                  <span>Online co-op · 2–4 players</span>
                </span>
                <Icon name="chevron" />
              </button>
            </div>

            <div data-row>
              <button
                class="mode daily"
                disabled={!uiState.engineReady || profile.daily.attempted}
                onclick={() => startRun('daily')}
              >
                <span class="glyph"><Icon name="daily" /></span>
                <span class="mode-label">
                  <strong>{profile.daily.attempted ? 'Daily complete' : 'Daily run'}</strong>
                  <span>
                    {#if profile.daily.attempted}
                      {profile.daily.score} pts · Resets 00:00 UTC
                    {:else}
                      {getCharacter(profile.config.characterId).name} · Corruption {profile.config
                        .corruption}
                    {/if}
                  </span>
                </span>
                <Icon name={profile.daily.attempted ? 'check' : 'chevron'} />
              </button>
            </div>

            <div class="tile-grid" data-row>
              <button
                class="tile"
                onclick={() => openPanel('roster')}
                aria-label="Fighters, {profile.unlocked} of {CHARACTERS.length} unlocked"
              >
                <Icon name="roster" />
                <span>Fighters</span>
              </button>
              <button class="tile" onclick={() => openPanel('shop')}>
                <Icon name="chip" />
                <span>Upgrades</span>
              </button>
              <button
                class="tile"
                onclick={() => {
                  feedback();
                  uiState.showRecords = true;
                }}
              >
                <Icon name="trophy" />
                <span>Records</span>
              </button>
              <button
                class="tile"
                onclick={() => {
                  feedback();
                  uiState.showGrimoire = true;
                }}
              >
                <Icon name="tree" />
                <span>Evolutions</span>
              </button>
            </div>

            <div class="utilities" data-row>
              <button
                onclick={() => {
                  feedback();
                  uiState.showHowTo = true;
                }}
              >
                <Icon name="help" />How to play
              </button>
              <button
                onclick={() => {
                  feedback();
                  uiState.showSettings = true;
                }}
              >
                <Icon name="settings" />Settings
              </button>
              {#if uiState.canInstall}
                <button
                  onclick={() => {
                    feedback();
                    void promptInstall();
                  }}
                >
                  <Icon name="download" />Install
                </button>
              {/if}
            </div>
          </div>
        {/if}
      </div>
      <span class="version tnum">v{__APP_VERSION__}</span>
    </div>
    {#if panel === 'saved' && checkpoint}
      <ContinueRun
        slot={checkpoint}
        onchoose={decide}
        onclose={() => {
          checkpoint = savedSolo();
          panel = 'none';
        }}
      />
    {:else if panel === 'arena'}
      <ArenaSelect onclose={() => (panel = 'none')} />
    {:else if panel === 'roster'}
      <FighterRoster onclose={() => (panel = 'none')} ondeploy={(id) => startRun('roster', id)} />
    {:else if panel === 'shop'}
      <UpgradeShop onclose={() => (panel = 'none')} />
    {/if}
  {/if}
</div>

<style>
  #main-menu {
    position: fixed;
    inset: 0;
    z-index: var(--z-menu);
    background: var(--color-bg-dark);
    pointer-events: auto;
  }

  #main-menu.hidden {
    display: none;
  }

  .menu-viewport {
    position: absolute;
    inset: 0;
    display: flex;
    container: menu-space / size;
    flex-direction: column;
    padding: var(--pad-top) var(--pad-right) var(--pad-bottom) var(--pad-left);
    --gap: clamp(10px, 1.65dvh, 18px);
  }
  .menu-content {
    position: relative;
    display: grid;
    grid-template-columns: 1.22fr 1fr;
    gap: 7%;
    align-items: center;
    width: min(100%, 74rem);
    margin: auto;
    flex: none;
  }
  .version {
    position: fixed;
    right: var(--pad-right);
    bottom: var(--pad-bottom);
    font-size: 0.68rem;
    color: #8093ae;
  }

  /* The title and fighter scale together, independently of the control text. */
  .brand {
    width: 100%;
    min-width: 0;
    container-type: inline-size;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    color: white;
  }
  h1 {
    width: max-content;
    margin: 0;
    font-family: var(--font-heading);
    font-weight: 800;
    font-size: min(13.8cqw, 9dvh);
    line-height: 0.91;
    letter-spacing: -0.038em;
    transform: skewX(-11deg);
    text-align: left;
    text-shadow:
      0 0.056em #3475aa,
      0 0.115em #0f214b,
      0 0 0.52em #00a7fc33;
  }
  .geo {
    display: flex;
    align-items: center;
    gap: 0.1em;
    margin-bottom: 0.035em;
    font-size: 1.13em;
    color: white;
  }
  .geo::after {
    content: '';
    flex: 1;
    height: 0.51em;
    margin-inline: 0.15em 0;
    transform: skewX(-19deg);
    background: linear-gradient(
      90deg,
      #30e6ff 0 75%,
      transparent 75% 78%,
      #30e6ff 78% 88%,
      transparent 88% 91%,
      #30e6ff 91%
    );
    box-shadow: 0 0.055em #0c91bf;
  }
  .fighters {
    display: block;
    color: #4befff;
    text-shadow:
      0 0.056em #088cce,
      0 0.116em #0d285e,
      0 0 0.52em #00b9ff55;
  }
  .tagline,
  .fighter-name {
    margin: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    text-transform: uppercase;
  }
  .tagline {
    margin-top: min(4cqw, 2.5dvh);
    gap: 1em;
    color: #b5d9f7;
    font: 700 clamp(0.68rem, 2.3cqw, 0.95rem)/1.2 var(--font-mono);
    letter-spacing: 0.38em;
    text-indent: 0.38em;
  }
  .tagline::before,
  .tagline::after {
    content: '';
    height: 2px;
    width: 3em;
    transform: skewX(-24deg);
    background: #4daad880;
  }
  .hero {
    width: 100%;
    height: min(55cqw, 37dvh);
    margin: min(2cqw, 1.75dvh) auto;
  }
  .fighter-name {
    gap: 0.8rem;
    font: 800 clamp(0.8rem, 3cqw, 1.05rem)/1.4 var(--font-heading);
    letter-spacing: 0.1em;
    text-shadow:
      0 1px 4px #03050e,
      0 0 12px #03050e;
  }
  .weapon {
    font: 500 clamp(0.6rem, 2.1cqw, 0.76rem)/1.2 var(--font-mono);
    letter-spacing: 0.065em;
    color: #b9d4f1;
    padding-left: 0.8rem;
    border-left: 1px solid #58778b;
  }

  .menu-actions {
    display: flex;
    flex-direction: column;
    min-width: 0;
    gap: var(--gap);
    font-family: var(--font-body);
    container-type: inline-size;
  }
  .status-strip {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: clamp(0.68rem, 2.65cqw, 0.825rem);
    color: #a7bbd6;
    text-transform: uppercase;
    font-weight: 700;
    letter-spacing: 0.065em;
    margin-bottom: 0.3rem;
    text-shadow:
      0 1px 4px #03050e,
      0 0 10px #03050e;
  }
  .status-strip .arena-button {
    display: flex;
    align-items: center;
    gap: 0.32em;
    position: relative;
    min-height: 28px;
    color: #bcefff;
    font-weight: 800;
    text-transform: uppercase;
    padding: 0 0.55em;
    background: #0a203ae0;
    border-radius: 8px;
    border: 1px solid #3a617e;
    letter-spacing: 0.04em;
  }
  .arena-button::before {
    position: absolute;
    content: '';
    inset: -7px -4px;
  }
  .status-strip .arena-button:hover {
    color: white;
    border-color: #39d4ed;
    background: #123656;
  }
  .status-strip .arena-button :global(svg) {
    font-size: 1.15em;
  }
  @container (max-width:355px) {
    .status-strip .credits > span {
      display: none;
    }
    .status-strip {
      letter-spacing: 0.015em;
      font-size: 0.64rem;
    }
    .status-strip .arena-button {
      gap: 3px;
    }
  }
  .status-strip > span {
    display: flex;
    gap: 0.5em;
    align-items: center;
  }
  .status-strip > span > span {
    color: #e4f1ff;
  }
  .status-strip .credits {
    color: var(--color-gold);
  }
  .status-strip :global(svg) {
    font-size: 1.5em;
  }
  button {
    all: unset;
    box-sizing: border-box;
    cursor: pointer;
    font: inherit;
    -webkit-tap-highlight-color: transparent;
    outline-offset: 3px;
  }
  button:focus-visible {
    outline: 2px solid #f1fcff;
  }
  button:disabled {
    cursor: default;
  }
  .mode {
    --accent: #91deff;
    position: relative;
    display: flex;
    width: 100%;
    align-items: center;
    gap: 4cqw;
    padding: 0.9rem 5cqw;
    min-height: clamp(68px, 9.5dvh, 86px);
    background:
      linear-gradient(110deg, color-mix(in srgb, var(--accent) 13%, transparent), transparent 68%),
      #0d142bfa;
    color: var(--accent);
    border: 1px solid color-mix(in srgb, var(--accent) 37%, transparent);
    border-radius: var(--r-md);
    box-shadow:
      inset 0 1px #fff1,
      0 6px 20px -5px #02061180;
    font-size: 1.2rem;
    transition:
      background-color 0.16s,
      border-color 0.16s,
      box-shadow 0.16s;
  }
  .mode:not(:disabled):hover {
    border-color: var(--accent);
    background-color: #19213c;
    box-shadow: 0 0 24px -10px var(--accent);
  }
  .mode:not(:disabled):active,
  .tile:active {
    transform: scale(0.985);
  }
  .glyph {
    display: grid;
    place-items: center;
    width: 1.25em;
    flex: none;
    font-size: 1.75rem;
  }
  .mode-label {
    display: flex;
    flex: 1;
    min-width: 0;
    flex-direction: column;
    gap: 0.25rem;
    line-height: 1.2;
  }
  .mode-label strong {
    color: #f5f9ff;
    font-size: clamp(1rem, 4cqw, 1.22rem);
    font-weight: 750;
    letter-spacing: 0.005em;
  }
  .mode-label > span {
    font: 500 clamp(0.69rem, 2.7cqw, 0.825rem)/1.35 var(--font-mono);
    color: #b7c6e0;
  }
  .play-cta {
    --accent: var(--color-primary);
    min-height: clamp(84px, 12dvh, 108px);
    background: linear-gradient(110deg, #66f7ff, #25dbf8 68%, #13bfdc);
    border: 0;
    box-shadow:
      inset 0 2px #e2ffffa3,
      inset 0 -5px #0186bf,
      0 6px 34px -8px #00cdff94;
    color: #041429;
    padding-bottom: 1.1rem;
    overflow: hidden;
  }
  .play-cta:not(:disabled):hover {
    background: linear-gradient(110deg, #9bfeff, #52e9ff 68%, #21c9f1);
    box-shadow:
      inset 0 2px #fff8,
      inset 0 -5px #0ba7cd,
      0 4px 32px -6px #00cdffbb;
  }
  .play-cta:disabled {
    filter: saturate(0.4);
  }
  .play-cta .mode-label strong {
    font: 800 clamp(1.4rem, 7.25cqw, 2.2rem)/1 var(--font-heading);
    text-transform: uppercase;
    letter-spacing: 0.055em;
    color: inherit;
  }
  .play-cta .mode-label > span {
    color: #083356;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.055em;
  }
  .play-cta .glyph {
    font-size: 2rem;
    width: 1.1em;
  }
  .stripes {
    flex: 0 0 18%;
    align-self: stretch;
    margin: -1.5rem -4% -1.5rem 0;
    transform: skewX(-22deg);
    background: linear-gradient(
      90deg,
      #087eac30 17%,
      transparent 17% 26%,
      #087eac45 26% 51%,
      transparent 51% 60%,
      #087eac55 60%
    );
  }
  .daily {
    --accent: #ffd252;
  }
  .daily:disabled {
    --accent: #91a3c4;
    color: #94a8c2;
  }
  .daily:not(:disabled) strong {
    color: #ffdf81;
  }
  .daily:disabled strong {
    color: #b7c8e0;
  }
  .coop {
    --accent: #94bcff;
  }
  .tile-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: clamp(0.25rem, 1.9cqw, 0.75rem);
    margin-top: 0.45rem;
  }
  .tile {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-direction: column;
    min-height: clamp(68px, 9.75dvh, 92px);
    gap: 0.4rem;
    border: 1px solid #a1cbff35;
    border-radius: var(--r-md);
    font-size: clamp(0.64rem, 2.8cqw, 0.84rem);
    font-weight: 650;
    color: #e3edff;
    background: linear-gradient(180deg, #172343, #101832);
    box-shadow: 0 6px 20px -5px #02061180;
    transition:
      background 0.16s,
      border-color 0.16s;
  }
  .tile :global(svg) {
    font-size: 1.6rem;
    color: #9fc2ff;
  }
  .tile:hover,
  .tile:focus-visible {
    border-color: #85dbff;
    background: #1b334f;
  }
  .tile:hover :global(svg),
  .tile:focus-visible :global(svg) {
    color: #58e8ff;
  }
  .utilities {
    display: flex;
    justify-content: center;
    gap: min(1rem, 2cqw);
  }
  .utilities button {
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 0.52em;
    min-height: var(--tap);
    font-size: clamp(0.74rem, 3cqw, 0.86rem);
    padding-inline: min(3.25cqw, 1.2rem);
    font-weight: 600;
    color: #b8cced;
    border-radius: var(--r-sm);
    background: #0509198a;
  }
  .utilities button:hover {
    color: white;
    background: #d4faff12;
  }
  .utilities :global(svg) {
    font-size: 1.4em;
  }

  @media (orientation: portrait), (max-width: 540px) {
    .menu-viewport {
      padding-top: calc(var(--safe-top) + clamp(0.6rem, 2dvh, 2rem));
      padding-bottom: calc(var(--safe-bottom) + 0.5rem);
    }
    .menu-content {
      display: flex;
      flex-direction: column;
      gap: clamp(0.75rem, 2dvh, 1.5rem);
      width: min(100%, 31rem);
    }
    /* A flexing hangar and controls sized against the usable viewport
       (after safe-area padding) keep both title and footer on small phones. */
    .menu-viewport:not(.party) .menu-content,
    .menu-viewport:not(.party) .brand {
      flex: 0 1 auto;
      min-height: 0;
    }
    h1,
    .tagline,
    .menu-actions {
      flex: none;
    }
    .menu-actions {
      width: 100%;
      gap: clamp(0.38rem, 1.3cqh, 1.1rem);
    }
    .mode:not(.play-cta) {
      min-height: clamp(54px, 9.4cqh, 88px);
      padding-block: clamp(0.45rem, 1.45cqh, 1rem);
    }
    .mode.play-cta {
      min-height: clamp(64px, 11.5cqh, 110px);
      padding-block: clamp(0.55rem, 1.6cqh, 1.05rem);
    }
    .tile-grid .tile {
      min-height: clamp(55px, 9.5cqh, 90px);
    }
    h1 {
      font-size: min(13cqw, 6.4dvh);
    }
    .hero {
      height: min(53cqw, 25dvh);
      min-height: 13dvh;
      margin: 0 auto;
    }
    .fighter-name,
    .version {
      display: none;
    }
    .tagline {
      font-size: 0.65rem;
      margin-top: 1.5dvh;
    }
    .party .tagline,
    .party .hero {
      display: none;
    }
    .party h1 {
      font-size: min(11cqw, 5dvh);
    }
    @container menu-space (max-height: 680px) {
      .lobby .brand {
        display: none;
      }
    }
    @container menu-space (max-height: 530px) {
      .menu-viewport:not(.party) .menu-content,
      .menu-viewport:not(.party) .brand {
        flex: none;
      }
      .hero {
        display: none;
      }
    }
  }
  @media (max-height: 740px) and (max-width: 1024px), (max-height: 610px) {
    .menu-viewport {
      --gap: 0.5rem;
      padding-block: calc(var(--safe-top) + 0.5rem) calc(var(--safe-bottom) + 0.4rem);
    }
    .menu-content {
      gap: clamp(0.4rem, 1.25dvh, 1rem);
    }
    .mode {
      min-height: 56px;
      padding-block: 0.6rem;
    }
    .play-cta {
      min-height: 68px;
      padding-block: 0.7rem 0.8rem;
    }
    .glyph {
      font-size: 1.6rem;
    }
    .play-cta .glyph {
      font-size: 1.8rem;
    }
    .tile {
      min-height: 61px;
      gap: 0.16rem;
    }
    .tile-grid {
      margin-top: 0.15rem;
    }
    .tile :global(svg) {
      font-size: 1.32rem;
    }
    .status-strip {
      margin-bottom: 0;
    }
  }
  @media (max-height: 560px) and (min-width: 541px) {
    /* Reclaim the margins on landscape phones. Keep both fixed action bars
       and the content between them large enough for touch. */
    #main-menu :global(.menu-sheet) {
      --gutter: 0.85rem;
      --sp-3: 0.32rem;
      --sp-4: 0.55rem;
      --sp-5: 0.32rem;
      --modal-max-h: calc(100dvh - var(--safe-top) - var(--safe-bottom) - 0.75rem);
      padding-block: var(--safe-top) var(--safe-bottom);
    }
    #main-menu :global(.menu-sheet .foot) {
      padding-bottom: var(--sp-3);
    }
    #main-menu :global(.menu-sheet.as-sheet .panel) {
      max-height: var(--modal-max-h);
    }
    #main-menu :global(.menu-sheet .grab) {
      display: none;
    }
    .menu-viewport {
      --gap: 0.35rem;
    }
    .menu-content {
      grid-template-columns: 1fr 1.15fr;
      gap: 4%;
    }
    .lobby .brand {
      display: none;
    }
    .lobby .menu-content {
      display: block;
      max-width: 50rem;
    }
    .mode {
      min-height: 48px;
      padding-block: 0.45rem;
    }
    .play-cta {
      min-height: 60px;
    }
    .play-cta .mode-label strong {
      font-size: 1.4rem;
    }
    .mode-label {
      gap: 0.1rem;
    }
    .mode-label strong {
      font-size: 0.95rem;
    }
    .mode-label > span {
      font-size: 0.66rem;
    }
    .tile {
      min-height: 52px;
    }
    .tile :global(svg) {
      font-size: 1.2rem;
    }
    .version {
      display: none;
    }
  }
  @media (max-height: 370px) and (min-width: 541px) {
    .tagline {
      gap: 0.5rem;
      white-space: nowrap;
      letter-spacing: 0.25em;
    }
    .tagline::before,
    .tagline::after {
      width: 2em;
    }
    .menu-viewport {
      --gap: 0.25rem;
      padding-block: calc(var(--safe-top) + 0.25rem) calc(var(--safe-bottom) + 0.25rem);
    }
    .fighter-name {
      font-size: 0.7rem;
      gap: 0.35rem;
    }
    .weapon {
      padding-left: 0.35rem;
      font-size: 0.55rem;
    }
    .mode {
      min-height: 46px;
      padding-block: 0.3rem;
    }
    .play-cta {
      min-height: 52px;
    }
    .tile {
      min-height: 48px;
    }
  }
  @media (max-height: 695px) and (max-width: 540px), (max-height: 350px) {
    #main-menu :global(.menu-sheet) {
      --sp-3: 0.34rem;
      --sp-4: 0.35rem;
      --gutter: 0.75rem;
    }
    #main-menu :global(.menu-sheet.as-sheet .panel) {
      max-height: calc(100dvh - var(--safe-top) - 6px);
    }
    #main-menu :global(.menu-sheet .ui-title) {
      font-size: 0.92rem;
    }
  }
  @container (max-width: 320px) {
    .utilities button {
      padding-inline: 0.45rem;
    }
    .utilities button:has(+ button + button) :global(svg) {
      display: none;
    }
    .stripes {
      flex-basis: 12%;
    }
    .mode-label > span {
      letter-spacing: 0;
    }
    .tile {
      font-size: 0.62rem;
    }
  }
</style>
