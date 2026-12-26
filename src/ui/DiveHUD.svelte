<script lang="ts">
  import { uiState } from '../core/UIState.svelte';
  import { ejectDive } from '../systems/BreachDiveSystem';
  import Icon from './Icon.svelte';

  const dive = $derived(uiState.dive);
  const clamp = (n: number) => Math.max(0, Math.min(1, n));
  const trace = $derived(dive ? clamp(dive.trace / Math.max(1, dive.traceMax)) : 0);
  const health = $derived(dive ? clamp(dive.health / Math.max(1, dive.healthMax)) : 0);
  const shield = $derived(clamp(uiState.breachShield));
  const objective = $derived(dive ? clamp(dive.progress / Math.max(1, dive.progressMax)) : 0);
  const seconds = $derived(Math.max(0, Math.ceil(dive?.secondsLeft ?? 0)));
  const touch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const blips = ['#ffda70', '#ffffff', '#53ffc8', '#ff5c7e'];

  function sentence(text: string) {
    return text === text.toUpperCase()
      ? (text.charAt(0) + text.slice(1).toLowerCase()).replace(/\bice\b/gi, 'ICE')
      : text;
  }

  // The system also sends the briefing as the first banner. Give both
  // sources one short-lived line, so the flight path stays clear.
  let update = $state('');
  $effect(() => {
    const d = dive;
    if (!d?.bannerSeq) return;
    const brief = d.banner === d.brief;
    update = sentence(d.banner);
    const timer = setTimeout(() => (update = ''), brief ? 3600 : 2200);
    return () => clearTimeout(timer);
  });
</script>

{#if dive}
  <div class="dive-hud tnum" style:--accent={dive.color}>
    <div class="edge" class:hurt={dive.hurt > 0}></div>
    <div class="top">
      <section class="objective panel" data-check aria-label="Dive objective">
        <div class="meta">
          <Icon name="target" />{dive.name}<span>Sec {dive.security}</span>{#if dive.overclock}<b
              >OC</b
            >{/if}
        </div>
        <strong>{dive.stage || dive.verb}</strong>
        <div class="details">{dive.objectiveText}</div>
        {#if dive.progressMax > 0}
          <div
            class="bar"
            role="progressbar"
            aria-label="Objective progress"
            aria-valuenow={Math.round(objective * 100)}
          >
            <i style:transform="scaleX({objective})"></i>
          </div>
        {/if}
        {#if update || dive.note}
          <div class="note" role="status">
            {dive.kind === 'stashden' && dive.note && dive.banner === dive.brief
              ? sentence(dive.note)
              : update || sentence(dive.note)}
          </div>
        {/if}
      </section>
      <div class="clock panel" class:warn={trace >= 0.6} class:danger={trace >= 0.82} data-check>
        <span class="remaining" role="timer"><Icon name="timer" />{seconds}s</span>
        <span class="trace">Trace {Math.floor(trace * 100)}%</span>
        <div
          class="bar"
          role="progressbar"
          aria-label="Trace"
          aria-valuenow={Math.round(trace * 100)}
        >
          <i style:transform="scaleX({trace})"></i>
          <span
            class="floor"
            style:left="{100 * clamp(dive.traceFloor / Math.max(1, dive.traceMax))}%"
          ></span>
        </div>
        <button
          class="eject"
          onclick={ejectDive}
          aria-label="Eject from dive"
          title="Eject from dive and forfeit its reward ({uiState.usingGamepad ? 'B' : 'Esc'})"
        >
          Eject
          {#if uiState.usingGamepad || !touch}<kbd>{uiState.usingGamepad ? 'B' : 'Esc'}</kbd>{/if}
        </button>
      </div>
    </div>

    <section class="vitals panel" data-check aria-label="Dive status">
      <div class="meter" class:danger={health < 0.34}>
        <div>
          <Icon name="health" />Integrity
          <b>{Math.max(0, Math.ceil(dive.health))}/{dive.healthMax}</b>
        </div>
        <div class="bar"><i style:transform="scaleX({health})"></i></div>
      </div>
      {#if uiState.isMultiplayer}
        <div
          class="meter shield"
          class:danger={shield < 0.35}
          title="Your squad defends this shield in the arena"
        >
          <div><Icon name="shield" />Door shield <b>{Math.ceil(shield * 100)}%</b></div>
          <div class="bar"><i style:transform="scaleX({shield})"></i></div>
        </div>
      {/if}
      <div class="threats">
        <span><i></i>{dive.iceCount} ICE</span>
        {#if dive.turretCount > 0}<span
            ><i></i>{dive.turretCount} {dive.turretCount === 1 ? 'gun' : 'guns'}</span
          >{/if}
      </div>
    </section>

    <div
      class="radar"
      data-check
      role="img"
      aria-label="Radar. Gold objectives, white active targets, green exits and red enemies."
    >
      <svg viewBox="-1.15 -1.15 2.3 2.3" aria-hidden="true">
        <circle cx="0" cy="0" r="1.1" fill="#050e23e8" stroke="#5784a4" stroke-width=".026" />
        <path d="M0-1.08V1.08M-1.08 0H1.08" stroke="#294c69" stroke-width=".016" />
        <circle cx="0" cy="0" r=".55" fill="none" stroke="#294c69" stroke-width=".018" />
        {#each Array((dive.radar.length / 3) | 0) as _, i (i)}
          {@const kind = dive.radar[i * 3 + 2]}
          <circle
            cx={dive.radar[i * 3]}
            cy={dive.radar[i * 3 + 1]}
            r={kind === 3 ? 0.054 : 0.092}
            fill={blips[kind] ?? '#fff'}
          />
        {/each}
        <circle cx="0" cy="0" r=".077" fill="#58eeff" stroke="#fff" stroke-width=".022" />
      </svg>
    </div>
  </div>
{/if}

<style>
  .dive-hud {
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: var(--z-hud);
    --pad: clamp(12px, 2vw, 24px);
    --top: calc(var(--safe-top) + var(--pad));
    --left: calc(var(--safe-left) + var(--pad));
    --right: calc(var(--safe-right) + var(--pad));
    --bottom: calc(var(--safe-bottom) + var(--pad));
    color: #eff6ff;
    font: 700 14px/1.28 var(--font-body);
  }
  .edge {
    position: absolute;
    inset: 0;
    box-shadow: inset 0 0 40px transparent;
  }
  .edge.hurt {
    box-shadow: inset 0 0 32px #ff24585c;
  }
  .panel {
    background: linear-gradient(110deg, #0d1d37f7, #050e21f0);
    border: 1px solid #385674;
    border-radius: 14px;
    box-shadow: 0 4px 18px #01071455;
  }
  .top {
    position: absolute;
    top: var(--top);
    left: var(--left);
    right: var(--right);
    display: flex;
    justify-content: space-between;
    align-items: start;
    gap: 12px;
  }
  .objective {
    display: grid;
    gap: 6px;
    padding: 13px 16px;
    width: min(370px, 50%);
    border-color: color-mix(in srgb, var(--accent) 42%, #233a52);
  }
  .meta,
  .meter div:first-child,
  .remaining,
  .threats,
  .threats span {
    display: flex;
    align-items: center;
    gap: 7px;
  }
  .meta {
    color: var(--accent);
    font: 800 12px/1.2 var(--font-mono);
    text-transform: uppercase;
    letter-spacing: 0.055em;
  }
  .meta span {
    color: #b9cbe4;
    margin-left: auto;
  }
  .meta b {
    color: #ffcf67;
  }
  .meta :global(svg),
  .meter :global(svg) {
    width: 16px;
    height: 16px;
    flex: none;
  }
  strong {
    font: 850 17px/1.3 var(--font-heading);
    text-wrap: balance;
  }
  .details {
    color: #dce9fc;
  }
  .note {
    font-size: 13px;
    color: var(--accent);
    font-weight: 600;
  }
  .bar {
    height: 6px;
    background: #273956;
    border-radius: 2px;
    position: relative;
    overflow: hidden;
  }
  .bar i {
    display: block;
    transform-origin: left;
    width: 100%;
    height: 100%;
    background: var(--ink, var(--accent));
  }
  .floor {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    background: #fff;
  }
  .clock {
    --ink: #73eaff;
    width: 284px;
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    gap: 4px 10px;
    padding: 10px 12px;
  }
  .clock.warn {
    --ink: #ffcc6a;
  }
  .clock .bar {
    grid-column: 1/3;
  }
  .remaining {
    font: 900 24px/1 var(--font-mono);
    color: var(--ink);
  }
  .remaining :global(svg) {
    width: 20px;
    height: 20px;
  }
  .trace {
    text-align: right;
    font: 700 13px/1.1 var(--font-mono);
  }
  .eject {
    grid-column: 3;
    grid-row: 1/3;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-direction: column;
    gap: 3px;
    min-height: 46px;
    min-width: 56px;
    color: #ffadc0;
    background: #47193388;
    border: 1px solid #8f3c5c;
    border-radius: 9px;
    cursor: pointer;
    pointer-events: auto;
    font: 800 13px/1 var(--font-body);
    touch-action: manipulation;
  }
  .eject:is(:hover, :focus-visible) {
    background: #722740;
  }
  .eject:focus-visible {
    outline: 2px solid white;
    outline-offset: 3px;
  }
  kbd {
    font: 700 10px/1 var(--font-mono);
  }
  .vitals {
    position: absolute;
    left: var(--left);
    bottom: var(--bottom);
    width: 248px;
    padding: 12px 14px;
    display: grid;
    gap: 9px;
  }
  .meter {
    --ink: #5df0c2;
    color: var(--ink);
    display: grid;
    gap: 5px;
  }
  .shield {
    --ink: #74dfff;
  }
  .meter b {
    margin-left: auto;
    color: white;
    font: 800 14px/1 var(--font-mono);
  }
  .clock.danger,
  .meter.danger {
    --ink: #ff88a9;
  }
  .threats {
    font: 750 12px/1 var(--font-mono);
    color: #c6d9f3;
    gap: 14px;
  }
  .threats i {
    background: #ff587a;
    width: 7px;
    height: 7px;
    border-radius: 50%;
  }
  .threats span + span i {
    background: #ffcf78;
    border-radius: 1px;
  }
  .radar {
    position: absolute;
    right: var(--right);
    bottom: var(--bottom);
    width: clamp(92px, 17vmin, 148px);
    aspect-ratio: 1;
  }
  .radar svg {
    display: block;
    width: 100%;
    height: 100%;
  }
  @media (max-width: 720px), (max-height: 520px) {
    .dive-hud {
      --pad: 8px;
      font-size: 12px;
    }
    .panel {
      border-radius: 10px;
    }
    .objective {
      width: min(340px, 57%);
      gap: 4px;
      padding: 8px 10px;
    }
    .meta {
      font-size: 10px;
    }
    .meta :global(svg),
    .meter :global(svg) {
      width: 13px;
      height: 13px;
    }
    strong {
      font-size: 13px;
      line-height: 1.16;
    }
    .note {
      font-size: 11px;
    }
    .clock {
      width: min(220px, 42%);
      gap: 2px 7px;
      padding: 6px 7px;
    }
    .eject {
      font-size: 12px;
      min-width: 48px;
      min-height: 44px;
    }
    .bar {
      height: 4px;
    }
    .trace {
      font-size: 11px;
    }
    .remaining {
      font-size: 18px;
      gap: 4px;
    }
    .remaining :global(svg) {
      width: 15px;
      height: 15px;
    }
    .vitals {
      width: 185px;
      padding: 8px 10px;
      gap: 6px;
    }
    .meter {
      gap: 3px;
    }
    .meter b,
    .threats {
      font-size: 11px;
    }
    .threats i {
      width: 6px;
      height: 6px;
    }
    .radar {
      width: clamp(74px, 21vmin, 100px);
    }
  }
  @media (max-width: 540px) and (orientation: portrait) {
    .top {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 6px;
    }
    .clock {
      grid-row: 1;
      width: 100%;
      padding: 4px 8px;
      gap: 1px 9px;
    }
    .clock .bar {
      height: 5px;
      margin-bottom: 4px;
    }
    .trace {
      font-size: 12px;
    }
    .remaining {
      font-size: 20px;
    }
    .objective {
      width: 100%;
    }
    .vitals {
      width: min(60%, 226px);
    }
  }
  @media (prefers-reduced-motion: no-preference) {
    .dive-hud {
      animation: connect 0.24s ease-out;
    }
    .edge {
      transition: box-shadow 0.1s;
    }
  }
  @keyframes connect {
    from {
      opacity: 0.4;
    }
  }
</style>
