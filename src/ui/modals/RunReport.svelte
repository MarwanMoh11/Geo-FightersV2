<script module lang="ts">
  const modeNames = { solo: 'Survival', coop: 'Co-op', daily: 'Daily', endless: 'Endless' };
  const date = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const number = new Intl.NumberFormat('en-US');
  const duration = (s: number) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
</script>

<script lang="ts">
  import { tick } from 'svelte';
  import { playMenuClick } from '../../core/audio';
  import { getCharacter } from '../../core/CharacterRegistry';
  import { getExploitById } from '../../core/ExploitRegistry';
  import { ARENAS } from '../../core/LevelData';
  import { PASSIVES } from '../../core/PassiveRegistry';
  import { getProtocol } from '../../core/ProtocolRegistry';
  import { THREATS, type RunRecord } from '../../core/runHistory';
  import { WEAPONS } from '../../core/WeaponRegistry';
  import Icon from '../Icon.svelte';
  import { getPassiveIcon, getWeaponIcon } from '../icons';
  import FighterArt from '../menu/FighterArt.svelte';

  let {
    run,
    archived = false,
    disabled = false,
  }: {
    run: RunRecord;
    archived?: boolean;
    disabled?: boolean;
  } = $props();
  const id = $props.id();
  let expanded = $state(false);
  let report: HTMLDivElement;
  let fighter = $derived(getCharacter(run.fighter));
  let protocol = $derived(getProtocol(run.protocol));
  let exploits = $derived(run.exploits.map(getExploitById).filter((e) => !!e));
  // Profiles can include retired equipment. Render only current, local definitions.
  let weapons = $derived(
    run.weapons
      .filter((s) => Object.hasOwn(WEAPONS, s.weaponId))
      .map(({ weaponId, level }) => ({
        name: WEAPONS[weaponId].name,
        art: getWeaponIcon(weaponId),
        level,
        evolved: WEAPONS[weaponId].isEvolved,
      })),
  );
  let passives = $derived(
    run.passives
      .filter((s) => Object.hasOwn(PASSIVES, s.passiveId))
      .map(({ passiveId, level }) => ({
        name: PASSIVES[passiveId].name,
        art: getPassiveIcon(passiveId),
        level,
      })),
  );

  async function toggle() {
    playMenuClick();
    expanded = !expanded;
    await tick();
    if (!report?.isConnected) return;
    const body = report.closest('.menu-scroll');
    if (!body) return;
    // Reveal the new content without moving the header or the action bar.
    const area = body.getBoundingClientRect();
    const block = report.getBoundingClientRect();
    const top = block.top - area.top - 6;
    const bottom = block.bottom - area.bottom + 6;
    if (top < 0) body.scrollBy(0, top);
    else if (bottom > 0) body.scrollBy(0, Math.min(top, bottom));
  }

  // Pad directions normally advance to the next control. Let players read
  // long builds a page at a time before leaving the disclosure button.
  function browse(e: KeyboardEvent) {
    if (!expanded || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    const body = report.closest('.menu-scroll');
    if (!body) return;
    const area = body.getBoundingClientRect();
    const block = report.getBoundingClientRect();
    const step = Math.max(32, (area.height - (e.currentTarget as HTMLElement).offsetHeight) * 0.8);
    const delta =
      e.key === 'ArrowDown'
        ? Math.min(block.bottom - area.bottom, step)
        : -Math.min(area.top - block.top, step);
    if (e.key === 'ArrowDown' ? delta > 1 : delta < -1) {
      e.preventDefault();
      body.scrollBy(0, delta);
    }
  }
</script>

{#snippet gear(
  title: string,
  slots: { name: string; art: string; level: number; evolved?: boolean }[],
)}
  {#if slots.length}
    <section>
      <h4>{title}</h4>
      <ul>
        {#each slots as slot (slot.name)}
          <li class:evolved={slot.evolved}>
            <span class="glyph" aria-hidden="true">
              {#if slot.art.startsWith('<svg')}{@html slot.art}{:else}<Icon name="chip" />{/if}
            </span>
            <span>{slot.name}</span>
            <strong class="tnum">
              {#if slot.evolved}<Icon name="star" /><span class="sr-only">Evolved </span>{/if}
              Lv {slot.level}
            </strong>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
{/snippet}

<div class="run-report" class:archived bind:this={report}>
  <button
    type="button"
    class="loadout-toggle"
    {disabled}
    aria-expanded={expanded}
    aria-controls="{id}-build"
    onclick={toggle}
    onkeydown={browse}
  >
    {#if archived}
      <span class="pilot"><FighterArt {fighter} /></span>
      <span class="pair">
        <strong>{fighter.name}</strong>
        <time datetime={new Date(run.at).toISOString()}>{date.format(run.at)}</time>
      </span>
      <span class="pair">
        <strong class="outcome" class:won={run.victory}>{run.victory ? 'Victory' : 'Defeat'}</strong
        >
        <span>{modeNames[run.mode]}</span>
      </span>
      <span class="pair points tnum">
        <strong>{number.format(run.score)} pts</strong>
        <span><Icon name="timer" /><span class="sr-only">Time </span>{duration(run.time)}</span>
      </span>
      <span class="sr-only">Final loadout</span>
    {:else}
      <strong class="title"><Icon name="chip" /> Final loadout</strong>
      <span class="damage tnum">{number.format(run.damage)} damage</span>
    {/if}
    <span class="arrow"><Icon name="chevron" /></span>
  </button>

  <div id="{id}-build" hidden={!expanded}>
    {#if expanded}
      <div class="build">
        <div class="setting">
          <span>{ARENAS[run.arena].name} · Corruption {run.corruption}</span>
          <span>Protocol <strong>{protocol?.name ?? 'None'}</strong></span>
        </div>
        {#if archived}
          <div class="metrics tnum">
            <span>Level <strong>{number.format(run.level)}</strong></span>
            <span>Kills <strong>{number.format(run.kills)}</strong></span>
            <span>Best combo <strong>×{number.format(run.combo)}</strong></span>
            <span>Damage <strong>{number.format(run.damage)}</strong></span>
          </div>
          {#if !run.victory && run.cause}
            <div class="cause"><Icon name="skull" /> Final hit · {THREATS[run.cause].name}</div>
          {/if}
        {/if}
        {#if weapons.length || passives.length}
          <div class="gear">
            {@render gear('Weapons', weapons)}
            {@render gear('Passives', passives)}
          </div>
        {:else}
          <span>No equipment available for this run.</span>
        {/if}
        {#if exploits.length}
          <section class="exploits">
            <h4>Exploits</h4>
            <span>{exploits.map((e) => e.name).join(' · ')}</span>
          </section>
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .run-report {
    position: relative;
    --line: #7aa7e542;
    --muted: #b7cbe5;
    --cyan: #84ebff;
    background: #0c162a;
    border: 1px solid var(--line);
    border-radius: 0.68rem;
    color: var(--muted);
    font: 550 0.8rem/1.35 var(--font-body);
    overflow-wrap: anywhere;
    scroll-margin-block: 0.45rem;
    container-type: inline-size;
  }
  .run-report:not(.archived) {
    margin-top: 0.55rem;
  }
  .run-report:has([aria-expanded='true']) {
    border-color: #5dbfd883;
  }
  .loadout-toggle {
    position: relative;
    display: grid;
    width: 100%;
    min-height: var(--tap);
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.7rem;
    padding: 0.55rem 0.85rem;
    color: inherit;
    font: inherit;
    text-align: left;
    border: none;
    border-radius: 0.62rem;
    background: linear-gradient(100deg, #18314b, #13203a);
    cursor: pointer;
    touch-action: pan-y;
    scroll-margin-block: 0.4rem;
  }
  .loadout-toggle[aria-expanded='true'] {
    position: sticky;
    /* Pin to the scrollport edge, including Modal's top padding. */
    top: calc(0px - var(--sp-4));
    z-index: 1;
    border-bottom: 1px solid var(--line);
    border-radius: 0.62rem 0.62rem 0 0;
  }
  /* Results use a more compact body gutter on smaller screens. */
  @media (max-width: 420px), (max-height: 600px) {
    .run-report:not(.archived) .loadout-toggle[aria-expanded='true'] {
      top: -0.84rem;
    }
  }
  @media (max-height: 490px) and (min-width: 541px) {
    .run-report:not(.archived) .loadout-toggle[aria-expanded='true'] {
      top: -0.58rem;
    }
  }
  .loadout-toggle:enabled:hover,
  .loadout-toggle:focus-visible {
    background: #203d59;
  }
  .loadout-toggle:disabled {
    cursor: wait;
    opacity: 0.65;
  }
  .arrow,
  .title,
  .points > span,
  .cause,
  li strong {
    display: flex;
    align-items: center;
    gap: 0.35rem;
  }
  .title,
  .arrow {
    color: var(--cyan);
  }
  .title {
    font-size: 0.91rem;
  }
  .arrow,
  .title :global(svg) {
    font-size: 1.15rem;
  }
  button[aria-expanded='true'] .arrow {
    transform: rotate(90deg);
  }
  .damage,
  .points {
    text-align: right;
  }
  .archived .loadout-toggle {
    grid-template-columns: 3.5rem minmax(0, 1fr) minmax(0, 0.8fr) minmax(0, 1.1fr) auto;
    min-height: 4.15rem;
  }
  @media (max-height: 490px) {
    .archived .loadout-toggle {
      min-height: var(--tap);
      padding-block: 0.32rem;
    }
  }
  .pilot {
    display: flex;
    height: 2.6rem;
  }
  .pair {
    display: grid;
    gap: 0.18rem;
    font-size: 0.76rem;
  }
  .pair strong {
    color: #f0f7ff;
    font-size: 0.89rem;
  }
  .pair .outcome,
  .cause {
    color: #ff97b7;
  }
  .pair .won {
    color: #6bf5bb;
  }
  .points strong {
    color: #ffe08d;
  }
  .points > span {
    justify-content: end;
  }
  .build {
    padding: 0.78rem 0.86rem;
    display: grid;
    gap: 0.68rem;
  }
  .setting,
  .exploits {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.25rem 0.7rem;
  }
  .setting strong,
  .metrics strong {
    color: #f3f8ff;
  }
  .metrics {
    display: grid;
    grid-template-columns: repeat(4, auto);
    gap: 0.35rem;
  }
  .metrics span {
    display: grid;
    align-content: start;
    font-size: 0.74rem;
  }
  .metrics strong {
    font-size: 0.9rem;
  }
  .gear {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(12rem, 100%), 1fr));
    gap: 0.7rem 1rem;
  }
  h4 {
    margin: 0;
    font: 750 0.78rem/1.4 var(--font-body);
    color: var(--cyan);
  }
  ul {
    margin: 0.24rem 0 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    align-items: center;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 0.5rem;
    padding: 0.34rem 0;
    font: 700 0.78rem/1.32 var(--font-body);
    color: #e3efff;
  }
  li + li {
    border-top: 1px solid #7298cb25;
  }
  li strong {
    color: var(--muted);
    font-size: 0.75rem;
  }
  li.evolved strong {
    color: #ffe08d;
  }
  .glyph {
    display: flex;
    width: 1.18rem;
    height: 1.18rem;
  }
  .glyph :global(svg) {
    width: 100%;
    height: 100%;
  }
  .exploits {
    justify-content: start;
    color: #e0c5ff;
    font: 700 0.78rem/1.42 var(--font-body);
  }
  .exploits h4 {
    color: inherit;
  }
  @container (max-width: 26rem) {
    .archived .loadout-toggle {
      grid-template-columns: 2.25rem minmax(0, 1.15fr) minmax(0, 0.82fr) minmax(0, 1.16fr) auto;
      gap: 0.45rem;
    }
    .pilot {
      height: 1.75rem;
    }
    .title {
      font-size: 0.84rem;
    }
    .loadout-toggle {
      gap: 0.35rem;
      padding: 0.58rem 0.56rem;
    }
    .build {
      padding: 0.64rem;
    }
    .pair,
    .damage {
      font-size: 0.72rem;
    }
    .pair strong {
      font-size: 0.78rem;
    }
  }
  @container (max-width: 20rem) {
    .archived .loadout-toggle {
      grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.82fr) minmax(0, 1.16fr) auto;
    }
    .pilot {
      display: none;
    }
    .metrics {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .arrow {
      font-size: 0.95rem;
    }
    .title :global(svg) {
      display: none;
    }
  }
</style>
