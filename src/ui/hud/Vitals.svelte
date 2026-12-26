<script lang="ts">
  import { uiState } from '../../core/UIState.svelte';
  import { squadSeat } from '../../core/squad';
  import { getCharacter } from '../../core/CharacterRegistry';
  import FighterArt from '../menu/FighterArt.svelte';
  import Icon from '../Icon.svelte';

  const percent = (value: number, max: number) =>
    max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  let local = $derived(uiState.isMultiplayer ? uiState.party.find((p) => p.isLocal) : null);
  const seat = $derived(uiState.isMultiplayer ? (local?.badge ?? squadSeat(uiState.peerId)) : null);
  let down = $derived(uiState.isMultiplayer && (local?.dead || uiState.health.current <= 0));
  let fighter = $derived(getCharacter(uiState.selectedCharacter));
  let hp = $derived(Math.max(0, Math.ceil(uiState.health.current)));
  let maxHp = $derived(Math.round(uiState.health.max));
  let health = $derived(percent(uiState.health.current, uiState.health.max));
  let xp = $derived(percent(uiState.xp, uiState.xpMax));
  let ready = $derived(uiState.overloadCharge >= 100 && !uiState.overloadActive && hp > 0);
  let charge = $derived(
    uiState.overloadActive
      ? percent(uiState.overloadTimer, fighter.mechanic.duration)
      : percent(uiState.overloadCharge, uiState.overloadMax),
  );
</script>

<div class="vitals tnum" class:low={health <= 30}>
  <div class="health" data-seat={seat?.number} style:--seat-color={seat?.color}>
    {#if seat}
      <b class="seat-number" role="img" aria-label="Your seat {seat.number}">{seat.number}</b>
    {:else}
      <span class="portrait"><FighterArt {fighter} /></span>
    {/if}
    <span class="identity">{fighter.name}</span>
    <span class="hp-val"><Icon name="health" />{hp}<span>/{maxHp}</span></span>
    {#key uiState.level}
      <span class="level">Lv {uiState.level}</span>
    {/key}
  </div>

  <div
    class="bar hp-bar"
    role="meter"
    aria-label="Health"
    aria-valuemin="0"
    aria-valuemax={maxHp}
    aria-valuenow={hp}
  >
    <div class="fill" style:transform="scaleX({health / 100})"></div>
  </div>

  <div class="xp-row">
    <span>XP</span>
    <div class="bar xp-rail">
      <div class="fill" style:transform="scaleX({xp / 100})"></div>
    </div>
    <span class="value">{Math.floor(uiState.xp)}<span>/{Math.ceil(uiState.xpMax)}</span></span>
  </div>

  {#if down}
    <div class="revive" class:awaiting={!local?.revivePct}>
      {#if local && local.revivePct > 0}
        <span role="status">Reviving</span>
        <div class="bar">
          <div class="fill" style:transform="scaleX({percent(local.revivePct, 100) / 100})"></div>
        </div>
        <span>{Math.round(local.revivePct)}%</span>
      {:else}
        <span role="status"
          >{uiState.rescueTarget
            ? 'Following pilot ' + squadSeat(uiState.rescueTarget).number
            : 'Down · Drift to an ally'}</span
        >
      {/if}
    </div>
  {:else}
    <div
      class="overload"
      class:ready
      class:active={uiState.overloadActive}
      title={fighter.mechanic.name + ' · ' + fighter.mechanic.description}
    >
      <span class="ability"><Icon name="bolt" />Overclock</span>
      {#if !ready}
        <div class="bar">
          <div class="fill" style:transform="scaleX({charge / 100})"></div>
        </div>
      {/if}
      {#if uiState.overloadActive}
        <span class="value">{Math.ceil(uiState.overloadTimer)}s</span>
      {:else if ready}
        <span class="ready-label" role="status"
          >Ready <kbd class:pointer-only={!uiState.usingGamepad}
            >{uiState.usingGamepad ? 'A' : 'Space'}</kbd
          ></span
        >
      {:else}
        <span class="value">{Math.floor(charge)}%</span>
      {/if}
    </div>
  {/if}
</div>

<style>
  .vitals {
    --life: #49f3c0;
    width: var(--hud-wing);
    height: var(--hud-vitals);
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 0.55rem 0.9rem 0.7rem;
    border: var(--hud-border);
    border-radius: var(--hud-radius);
    box-shadow: var(--hud-shadow);
    background: var(--hud-surface);
    font: 700 0.83rem/1.1 var(--font-mono);
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.01em;
  }
  .low {
    --life: #ff648e;
    border-color: #ff498596;
  }
  .health,
  .xp-row,
  .overload,
  .hp-val,
  .ability {
    display: flex;
    align-items: center;
    gap: 0.58rem;
  }
  .health {
    --seat-size: 20px;
    --seat-font: 13px;
  }
  .portrait {
    width: 2.4rem;
    height: 1.6rem;
    margin-right: -0.15rem;
  }
  .identity {
    font: 800 0.86rem/1.2 var(--font-heading);
    letter-spacing: 0.04em;
    color: #f2f9ff;
  }
  .hp-val {
    gap: 0;
    margin-left: auto;
    font-size: 1rem;
    color: var(--life);
  }
  .hp-val :global(svg) {
    font-size: 1.05em;
    stroke-width: 2.4;
    margin-right: 0.3rem;
  }
  .hp-val span,
  .value span {
    color: #c8d8ed;
  }
  .level {
    white-space: nowrap;
    color: #05162a;
    background: #72e8ff;
    border-radius: 0.3rem;
    font: 800 0.78rem/1.15 var(--font-body);
    letter-spacing: 0.02em;
    padding: 0.22rem 0.38rem;
    animation: level 0.75s ease-out;
  }
  @keyframes level {
    from {
      background: white;
      box-shadow: 0 0 16px #58d6ff;
    }
  }
  .bar {
    flex: 1;
    overflow: hidden;
    height: 0.38rem;
    border-radius: 2px;
    background: #2a3a55;
  }
  .hp-bar {
    flex: none;
    height: 0.65rem;
    color: var(--life);
    mask-image: repeating-linear-gradient(
      to right,
      black 0 calc(10% - 2px),
      transparent calc(10% - 2px) 10%
    );
  }
  .fill {
    height: 100%;
    background: currentColor;
    transform-origin: left;
    transition: transform 0.13s linear;
  }
  .hp-bar[aria-valuenow='0'] .fill {
    transition: none;
  }
  .xp-row {
    color: #5edfff;
  }
  .overload {
    color: #ffda70;
    justify-content: space-between;
  }
  .ability {
    gap: 0.24rem;
    font: 700 0.8rem/1 var(--font-body);
  }
  .ability :global(svg) {
    font-size: 1.22em;
    fill: currentColor;
  }
  .value {
    color: #f6faff;
  }
  .revive {
    display: flex;
    align-items: center;
    gap: 0.46em;
    color: #ffd877;
    font: 750 0.8rem/1 var(--font-body);
  }
  .revive.awaiting {
    color: #ff93ac;
  }
  .ready-label {
    text-transform: uppercase;
    font-size: 0.78rem;
    letter-spacing: 0.08em;
  }
  .ready-label kbd {
    font: inherit;
    font-size: 0.68rem;
    color: #101624;
    background: #ffda70;
    padding: 0.12rem 0.42rem;
    border-radius: 3px;
  }
  .active,
  .active .value {
    color: #ff9f47;
  }
  @media (max-width: 1000px), (max-height: 595px) {
    .health {
      --seat-size: 16px;
      --seat-font: 11px;
    }
    .vitals {
      font-size: 0.74rem;
      padding: 0.5rem 0.68rem;
    }
    .health,
    .xp-row,
    .overload {
      gap: 0.38rem;
    }
    .portrait {
      display: none;
    }
    .hp-val {
      font-size: 0.875rem;
    }
    .identity {
      font-size: 0.72rem;
    }
    .hp-bar {
      height: 0.55rem;
    }
    .level,
    .ability {
      font-size: 0.74rem;
    }
  }
  @media (max-width: 760px), (max-height: 465px) {
    .vitals {
      padding: 0.4rem 0.55rem;
      font-size: 0.69rem;
    }
    .health,
    .xp-row,
    .overload {
      gap: 0.34rem;
    }
    .identity {
      display: none;
    }
    .hp-val {
      margin: 0 auto 0 0;
      font-size: 0.82rem;
    }
    .hp-bar {
      height: 0.45rem;
    }
    .level {
      padding: 0.12rem 0.26rem;
    }
    .ability,
    .revive,
    .level,
    .ready-label {
      font-size: 0.69rem;
    }
    .ability {
      gap: 0.18rem;
    }
    .ready-label kbd.pointer-only {
      display: none;
    }
  }
  @media (max-width: 350px) {
    .vitals {
      padding-inline: 0.42rem;
    }
    .ability :global(svg),
    .health[data-seat] .hp-val :global(svg) {
      display: none;
    }
  }
</style>
