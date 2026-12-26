<script lang="ts">
  import { tabKeys } from '../controls/tabKeys';
  const id = $props.id();
  import { uiState } from '../../core/UIState.svelte.ts';
  import {
    getSettings,
    onSettingsChange,
    setSetting as updateSetting,
    resetSettings as reset,
    type GameSettings,
  } from '../../core/SettingsManager';
  import Modal from '../Modal.svelte';
  import Toggle from '../controls/Toggle.svelte';
  import Segmented from '../controls/Segmented.svelte';
  import Slider from '../controls/Slider.svelte';
  import ProfileTransfer from './ProfileTransfer.svelte';
  import SettingRow from '../controls/SettingRow.svelte';

  let settings = $state(getSettings());

  // Other surfaces can update a preference while this modal is closed.
  $effect(() => onSettingsChange((next) => (settings = next)));

  function close() {
    uiState.showSettings = false;
  }

  const TABS = [
    { id: 'audio', label: 'Audio' },
    { id: 'display', label: 'Display' },
    { id: 'gameplay', label: 'Controls' },
    { id: 'profile', label: 'Profile' },
  ] as const;

  const PAD_CONTROLS = [
    ['Stick / D-pad', 'Move or navigate with the left stick or D-pad'],
    ['A', 'Confirm or use a charged Overclock'],
    ['B', 'Go back or eject'],
    ['X', 'Jack in at a door'],
    ['RB', 'Attempt a harder breach'],
    ['LB', 'Use a skeleton key'],
    ['Y', 'Ping your squad'],
    ['Start', 'Pause or resume'],
    ['LB / RB', 'Cycle through menu actions and sliders'],
  ];

  const QUALITY_HINT: Record<string, string> = {
    auto: 'Adapts resolution automatically to keep the game smooth on any device.',
    low: 'Lowest detail — best for older or weaker devices.',
    medium: 'Balanced visuals and performance.',
    high: 'Maximum visuals — needs a capable device.',
  };

  const FPS_HINT: Record<number, string> = {
    30: 'Best battery life — good for long mobile sessions.',
    60: 'Smooth and efficient (recommended).',
    0: "Uncapped — uses your display's full refresh rate. Drains battery.",
  };

  const isTouch =
    typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
</script>

<Modal
  open={uiState.showSettings}
  eyebrow="Configuration"
  title="Settings"
  size="md"
  tone="cyan"
  backdropClose
  onclose={close}
>
  <div class="ui-tabs" role="tablist" aria-label="Settings sections">
    {#each TABS as tab (tab.id)}
      <button
        class="ui-tab"
        role="tab"
        id="{id}-tab-{tab.id}"
        aria-controls="{id}-content"
        tabindex={uiState.activeSettingsTab === tab.id ? 0 : -1}
        onkeydown={tabKeys}
        aria-selected={uiState.activeSettingsTab === tab.id}
        onclick={() => (uiState.activeSettingsTab = tab.id)}
      >
        {tab.label}
      </button>
    {/each}
  </div>

  <div
    class="tab-body"
    id="{id}-content"
    role="tabpanel"
    aria-labelledby="{id}-tab-{uiState.activeSettingsTab}"
    tabindex="0"
  >
    {#if uiState.activeSettingsTab === 'audio'}
      <SettingRow layout="stack">
        <Slider
          id="masterVol"
          label="Master volume"
          value={settings.masterVolume}
          display={`${settings.masterVolume}%`}
          oninput={(v) => updateSetting('masterVolume', v)}
        />
      </SettingRow>
      <SettingRow layout="stack">
        <Slider
          id="musicVol"
          label="Music volume"
          value={settings.musicVolume}
          display={`${settings.musicVolume}%`}
          oninput={(v) => updateSetting('musicVolume', v)}
        />
      </SettingRow>
      <SettingRow layout="stack">
        <Slider
          id="sfxVol"
          label="Sound effects"
          value={settings.sfxVolume}
          display={`${settings.sfxVolume}%`}
          oninput={(v) => updateSetting('sfxVolume', v)}
        />
      </SettingRow>
      <SettingRow label="Music" hint="Turn the soundtrack off without muting effects.">
        <Toggle
          id="musicToggle"
          label="Music enabled"
          checked={settings.musicEnabled}
          onchange={(v) => updateSetting('musicEnabled', v)}
        />
      </SettingRow>
    {:else if uiState.activeSettingsTab === 'display'}
      <SettingRow
        label="Graphics quality"
        hint={QUALITY_HINT[settings.qualityLevel]}
        layout="stack"
      >
        <Segmented
          id="qualitySelect"
          label="Graphics quality"
          value={settings.qualityLevel}
          options={[
            { value: 'auto', label: 'AUTO' },
            { value: 'low', label: 'LOW' },
            { value: 'medium', label: 'MED' },
            { value: 'high', label: 'HIGH' },
          ]}
          onchange={(v) => updateSetting('qualityLevel', v as GameSettings['qualityLevel'])}
        />
      </SettingRow>
      <SettingRow label="Frame rate cap" hint={FPS_HINT[settings.fpsLimit]} layout="stack">
        <Segmented
          id="fpsLimitSelect"
          label="Frame rate cap"
          value={settings.fpsLimit}
          options={[
            { value: 30, label: '30' },
            { value: 60, label: '60' },
            { value: 0, label: 'MAX' },
          ]}
          onchange={(v) => updateSetting('fpsLimit', v as GameSettings['fpsLimit'])}
        />
      </SettingRow>
      <SettingRow layout="stack" hint="Zoom in to see your fighter, or out for more of the arena.">
        <Slider
          id="cameraZoom"
          label="Camera zoom"
          min={85}
          max={120}
          step={5}
          value={settings.cameraZoom}
          display={`${settings.cameraZoom}%`}
          oninput={(v) => updateSetting('cameraZoom', v)}
        />
      </SettingRow>
      <SettingRow
        label="Reduce motion"
        hint="Limit camera movement, particles and interface animation. Also follows your device settings."
      >
        <Toggle
          id="reduceMotion"
          label="Reduce motion"
          checked={settings.reduceMotion}
          onchange={(v) => updateSetting('reduceMotion', v)}
        />
      </SettingRow>
      <SettingRow
        label="Reduce flashes"
        hint="Turn off bloom and hit flashes. Dim blasts and friendly fire while keeping attack warnings visible."
      >
        <Toggle
          id="reduceFlashes"
          label="Reduce flashes"
          checked={settings.reduceFlashes}
          onchange={(v) => updateSetting('reduceFlashes', v)}
        />
      </SettingRow>
      <SettingRow label="Show FPS counter" hint="Live frame-rate readout in the corner.">
        <Toggle
          id="fpsToggle"
          label="Show FPS counter"
          checked={settings.showFps}
          onchange={(v) => updateSetting('showFps', v)}
        />
      </SettingRow>
    {:else if uiState.activeSettingsTab === 'profile'}
      <SettingRow
        layout="stack"
        label="Public leaderboard"
        hint={settings.scoreSharing === 'off'
          ? 'Keep new scores on this device. Existing public entries stay on the board.'
          : settings.scoreSharing === 'anonymous'
            ? 'Post runs of 30 seconds or more as ANON. Your squad still sees your callsign.'
            : 'Post runs of 30 seconds or more with your callsign, fighter and run stats.'}
      >
        <Segmented
          id="score-sharing"
          label="Score sharing"
          value={settings.scoreSharing}
          options={[
            { value: 'off', label: 'Off' },
            { value: 'anonymous', label: 'Anonymous' },
            { value: 'named', label: 'Callsign' },
          ]}
          onchange={(v) => updateSetting('scoreSharing', v)}
        />
      </SettingRow>
      <ProfileTransfer />
    {:else if uiState.activeSettingsTab === 'gameplay'}
      <SettingRow
        label="Auto-pick upgrades"
        layout="stack"
        hint={settings.upgradeAssist === 'manual'
          ? 'Choose each upgrade yourself.'
          : settings.upgradeAssist === 'owned'
            ? 'Level your current equipment when offered. You choose new gear.'
            : 'Choose from your three cards, prioritizing evolution pairs and emergency heals.'}
      >
        <Segmented
          id="assist"
          label="Auto-pick upgrades"
          value={settings.upgradeAssist}
          options={[
            { value: 'manual', label: 'Off' },
            { value: 'owned', label: 'Owned' },
            { value: 'all', label: 'All' },
          ]}
          onchange={(v) => updateSetting('upgradeAssist', v)}
        />
      </SettingRow>
      <SettingRow label="Damage numbers" hint="Show the damage each hit deals.">
        <Toggle
          id="dmgNumToggle"
          label="Damage numbers"
          checked={settings.showDamageNumbers}
          onchange={(v) => updateSetting('showDamageNumbers', v)}
        />
      </SettingRow>

      {#if isTouch}
        <SettingRow layout="stack" hint="How far you drag to reach full speed.">
          <Slider
            id="sens"
            label="Joystick sensitivity"
            min={25}
            max={150}
            value={settings.joystickSensitivity}
            display={`${settings.joystickSensitivity}%`}
            oninput={(v) => updateSetting('joystickSensitivity', v)}
          />
        </SettingRow>
        <SettingRow
          label="Left-handed layout"
          hint="Moves the ability button to the left of the screen."
        >
          <Toggle
            id="invertToggle"
            label="Left-handed layout"
            checked={settings.invertControls}
            onchange={(v) => updateSetting('invertControls', v)}
          />
        </SettingRow>
      {/if}
      {#if uiState.usingGamepad}
        <div class="keymap">
          <h3 class="keymap-title">Controller</h3>
          {#each PAD_CONTROLS as [button, action] (button)}
            <div class="keymap-row">
              <span class="keys"><kbd class="kbd">{button}</kbd></span>
              <span class="keymap-desc">{action}</span>
            </div>
          {/each}
          <p class="keymap-note">Text entry or starting audio may need a keyboard or a tap.</p>
        </div>
      {:else if !isTouch}
        <!-- Keyboard players get the actual key map instead of touch options
             that do nothing on their device. -->
        <div class="keymap">
          <h3 class="keymap-title">Keyboard</h3>
          <div class="keymap-row">
            <span class="keys"
              ><kbd class="kbd">W</kbd><kbd class="kbd">A</kbd><kbd class="kbd">S</kbd><kbd
                class="kbd">D</kbd
              ></span
            >
            <span class="keymap-desc">Move (arrow keys also work)</span>
          </div>
          <div class="keymap-row">
            <span class="keys"><kbd class="kbd">SPACE</kbd></span>
            <span class="keymap-desc">Trigger Overclock when charged</span>
          </div>
          <div class="keymap-row">
            <span class="keys"><kbd class="kbd">E</kbd></span>
            <span class="keymap-desc">Interact — breach a node you're standing at</span>
          </div>
          <div class="keymap-row">
            <span class="keys"><kbd class="kbd">Q</kbd><kbd class="kbd">F</kbd></span>
            <span class="keymap-desc">Risk a harder hack or use a skeleton key</span>
          </div>
          <div class="keymap-row">
            <span class="keys"><kbd class="kbd">G</kbd></span>
            <span class="keymap-desc">Ping your squad</span>
          </div>
          <div class="keymap-row">
            <span class="keys"><kbd class="kbd">ESC</kbd></span>
            <span class="keymap-desc">Pause and resume</span>
          </div>
          <p class="keymap-note">Aim and fire are automatic. Standard controllers are supported.</p>
        </div>
      {/if}
    {/if}
  </div>

  {#snippet footer()}
    <button class="ui-btn ghost" onclick={reset}>Reset defaults</button>
    <button class="ui-btn primary" onclick={close}>Done</button>
  {/snippet}
</Modal>

<style>
  @media (max-width: 500px) {
    .ui-tabs {
      gap: 0.1rem;
    }
    .ui-tab {
      padding: 0 0.12rem;
      font-size: clamp(0.58rem, 2.75vw, 0.73rem);
      letter-spacing: 0.04em;
    }
  }

  .tab-body {
    margin-top: var(--sp-4);
    display: flex;
    flex-direction: column;
    /* A fixed floor stops the sheet resizing as you switch tabs, which
       otherwise makes the footer buttons jump under your thumb. */
    min-height: 15rem;
  }

  .keymap {
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
    padding-top: 0.4rem;
  }
  .keymap-title {
    margin: 0;
    font-size: var(--fs-label);
    font-weight: 700;
    color: var(--color-text-main);
  }
  .keymap-row {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .keys {
    flex: 0 0 8.5rem;
    display: flex;
    gap: 0.2rem;
  }
  .keymap-desc {
    font-size: var(--fs-caption);
    line-height: 1.4;
    color: var(--color-text-dim);
  }
  .keymap-note {
    margin: 0.3rem 0 0;
    font-size: var(--fs-caption);
    line-height: 1.5;
    color: var(--color-primary);
  }
</style>
