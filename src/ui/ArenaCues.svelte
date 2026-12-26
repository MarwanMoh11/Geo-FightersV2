<script lang="ts">
  import { uiState } from '../core/UIState.svelte';
  import { squadSeat } from '../core/squad';
  import { controlsEnabled } from '../systems/InputSystem';
  import { locate, watchHud } from '../systems/WayfindingSystem';
  import Icon from './Icon.svelte';

  const active = $derived(controlsEnabled());
  const objective = $derived(uiState.uplink);
  const poi = $derived(uiState.waypoint);
  const me = $derived(uiState.party.find((p) => p.isLocal));
  const self = $derived(me?.badge ?? squadSeat(uiState.peerId));
  const down = $derived(uiState.isMultiplayer && uiState.health.current <= 0);
  const bracket = 'M4 36 8 26 16 18 M84 18 92 26 96 36';
  const field = $derived(
    uiState.insideLeakZone
      ? 'leak'
      : uiState.insideDefragZone
        ? 'defrag'
        : uiState.insideOverclockZone
          ? 'overclock'
          : '',
  );
  const touch =
    typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
</script>

{#if active}
  <div class="guidance tnum" use:watchHud>
    {#if uiState.bossHealth.active}
      <div
        class="anchor boss-bearing"
        hidden
        use:locate={'boss'}
        role="img"
        aria-label="Boss off screen"
      >
        <div class="tag"><Icon name="warn" /><span>Boss</span></div>
      </div>
    {/if}
    {#if uiState.isMultiplayer}
      <div
        class="anchor local"
        hidden
        use:locate={'self'}
        class:down
        class:reviving={down && !!me?.revivePct}
        class:named={down || uiState.gameTime < 4}
        data-seat={self.number}
        style:--seat-color={self.color}
      >
        <div class="tag">
          {#if down}
            <Icon name="health" /><span>{me?.revivePct ? me.revivePct + '%' : 'Down'}</span>
          {:else if uiState.gameTime < 4}
            <b class="seat-number" role="img" aria-label="Seat {self.number}">{self.number}</b>
            <span>You</span>
          {/if}
        </div>
        <!-- The tag stays first for locate's size observer. Open corners
             mark the ship without covering it or nearby projectiles. -->
        <svg class="pilot-brackets" viewBox="0 0 100 100" fill="none" aria-hidden="true">
          <path d={bracket} class="rim" />
          <path d={bracket} stroke="white" />
          <g transform="translate(0 100) scale(1 -1)">
            <path d={bracket} class="rim" />
            <path d={bracket} stroke="currentColor" />
          </g>
        </svg>
      </div>
      {#each uiState.party as p (p.connectionId)}
        {#if !p.isLocal && !p.away}
          {@const seat = p.badge}
          <div
            class="anchor mate"
            hidden
            use:locate={'pilot-' + p.connectionId}
            class:down={p.dead}
            class:reviving={p.dead && p.revivePct > 0}
            class:cover={p.diving}
            class:compact={uiState.party.length > 2 && !p.dead && !p.diving}
            data-seat={seat.number}
            style:--seat-color={seat.color}
          >
            <div class="tag">
              <b class="seat-number" role="img" aria-label="Seat {seat.number}">{seat.number}</b>
              {#if p.dead}<Icon name="health" />{:else if p.diving}<Icon name="shield" />{/if}
              <span>{p.dead && p.revivePct > 0 ? p.revivePct + '%' : p.name}</span>
            </div>
          </div>
        {/if}
      {/each}
      {#each uiState.squadPings as ping (ping.id)}
        {@const name = uiState.party.find((p) => p.connectionId === ping.id)?.name ?? 'Pilot'}
        <div class="anchor ping" hidden class:down={ping.down} use:locate={'ping-' + ping.id}>
          <div
            class="tag"
            role="status"
            aria-label={name + (ping.down ? ' needs a revive' : ' marked a position')}
          >
            <Icon name={ping.down ? 'health' : 'signal'} /><span
              >{ping.down ? 'Help' : 'Rally'}</span
            >
          </div>
        </div>
      {/each}
    {/if}
    {#if objective}
      <div class="anchor uplink" hidden use:locate={'uplink'}>
        <div class="tag">
          <Icon name="signal" /><span>{objective.count ? objective.percent + '%' : 'Uplink'}</span>
        </div>
      </div>
    {:else if !uiState.bossHealth.active && poi && !uiState.breachPrompt && !uiState.hazardWarning}
      <div class="anchor poi" hidden use:locate={'poi'} style:--accent={poi.color}>
        <div class="tag"><span>{poi.label}</span></div>
      </div>
    {/if}

    {#if uiState.hazardWarning || down || ((objective || field) && !uiState.breachPrompt)}
      <div
        class="objective"
        class:danger={uiState.hazardWarning !== '' || down || field === 'leak'}
        class:reviving={!uiState.hazardWarning && down && !!me?.revivePct}
      >
        {#if uiState.hazardWarning}
          <span role="alert"><Icon name="warn" />{uiState.hazardWarning}</span>
        {:else if down}
          <span role="status"
            ><Icon name="health" />{me?.revivePct
              ? 'Reviving · ' + me.revivePct + '%'
              : uiState.rescueTarget
                ? 'Auto-drift · Steer to cancel'
                : uiState.usingGamepad
                  ? 'Y · Ping and follow an ally'
                  : touch
                    ? 'Tap Ping to follow an ally'
                    : 'G · Ping and follow an ally'}</span
          >
        {:else if field === 'leak'}
          <span role="alert"><Icon name="warn" /> Leak · Leave the square</span>
        {:else if objective}
          <span
            ><Icon name="signal" />{objective.count ? 'Holding uplink' : 'Hold the green ring'}
            <b>{objective.seconds}s</b></span
          >
          <div
            class="progress"
            role="progressbar"
            aria-label="Uplink capture"
            aria-valuenow={objective.percent}
          >
            <i style:transform={'scaleX(' + objective.percent / 100 + ')'}></i>
          </div>
        {:else if field === 'defrag'}
          <span role="status" class="heal"
            ><Icon name="health" /> Defrag · +3 HP/s · +30% speed</span
          >
        {:else if field === 'overclock'}
          <span role="status" class="surge"><Icon name="bolt" /> Overclock · 2× fire rate</span>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .guidance {
    position: fixed;
    inset: 0;
    box-sizing: border-box;
    padding: var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left);
    z-index: calc(var(--z-hud) - 2);
    pointer-events: none;
    overflow: hidden;
    --accent: #7fffd0;
  }
  .anchor {
    position: absolute;
    left: 0;
    top: 0;
    pointer-events: none;
    filter: drop-shadow(0 1px 2px #02091a);
  }
  .tag,
  .objective {
    display: flex;
    align-items: center;
    gap: 4px;
    color: var(--accent);
    border-radius: 5px;
    background: rgba(4, 12, 29, 0.9);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 50%, transparent);
    font: 750 11px/1.2 var(--font-mono);
    text-transform: uppercase;
    white-space: nowrap;
  }
  .tag {
    position: absolute;
    transform: translate(-50%, -50%);
    translate: var(--offset, none);
    padding: 3px 6px;
  }
  .tag span {
    display: block;
    max-width: 86px;
    text-overflow: ellipsis;
    overflow: hidden;
  }
  .tag :global(svg) {
    width: 12px;
    height: 12px;
    flex: none;
  }
  .anchor::after {
    background: var(--accent);
    content: '';
    position: absolute;
    transform: translate(-50%, 11px);
    width: 9px;
    height: 5px;
    clip-path: polygon(0 0, 100% 0, 50% 100%);
  }
  .anchor:global(.edge)::after {
    display: none;
  }
  .anchor:global(.edge) .tag::after {
    content: '';
    width: 10px;
    height: 10px;
    flex: none;
    background: var(--accent);
    clip-path: polygon(0 0, 100% 50%, 0 100%, 22% 50%);
    transform: rotate(var(--bearing));
  }
  .anchor:global(.edge.west) .tag::after {
    order: -1;
  }
  .boss-bearing {
    --accent: #ff789e;
  }
  .boss-bearing .tag {
    padding: 4px 7px;
    color: #fff1f6;
    border: 1px solid #ff608c;
    border-radius: 7px;
    background: linear-gradient(110deg, #44172c, #210e21);
    box-shadow: 0 1px 7px #060816;
    font-size: 12px;
    letter-spacing: 0.04em;
  }
  .boss-bearing .tag :global(svg) {
    color: var(--accent);
    width: 14px;
    height: 14px;
  }
  .boss-bearing:global(.edge) .tag::after {
    width: 12px;
    height: 12px;
  }
  .local {
    --accent: #fff;
    z-index: 1;
  }
  .local .tag:empty,
  .local:not(.named)::after {
    display: none;
  }
  .local::after {
    width: 10px;
    height: 6px;
  }
  .pilot-brackets {
    position: absolute;
    top: var(--self-lift);
    left: 0;
    transform: translate(-50%, -50%);
    width: var(--self-size);
    height: var(--self-size);
    color: #54ecff;
    stroke-width: 2.2;
    stroke-linecap: round;
    stroke-linejoin: round;
    overflow: visible;
  }
  .pilot-brackets path {
    vector-effect: non-scaling-stroke;
  }
  .pilot-brackets .rim {
    stroke: #031126;
    stroke-width: 4.5;
  }
  .down .pilot-brackets {
    color: var(--accent);
  }
  .mate .tag,
  .local.named:not(.down) .tag {
    --seat-size: 14px;
    padding: 3px 5px 3px 3px;
  }
  .mate {
    --accent: var(--seat-color);
  }
  .cover {
    --accent: #cdacff;
  }
  .ping {
    --accent: #ffe780;
  }
  .ping:not(.edge)::after {
    transform: translate(-50%, -16px) rotate(180deg);
  }
  .down,
  .danger {
    --accent: #ff93ac;
  }
  .reviving {
    --accent: #ffe185;
  }
  .poi:not(.edge) .tag {
    background: #050b1ecf;
    box-shadow: none;
  }
  .poi .tag span {
    max-width: 84px;
  }
  .objective {
    position: absolute;
    bottom: calc(var(--safe-bottom) + clamp(18px, 4vh, 44px));
    left: 50%;
    transform: translateX(-50%);
    flex-direction: column;
    gap: 6px;
    padding: 9px 13px;
    letter-spacing: 0.05em;
    border-radius: 10px;
    background: #051122ed;
    font-size: 13px;
  }
  .objective span {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .objective b {
    color: white;
  }
  .heal {
    color: #e5bbff;
  }
  .surge {
    color: #8df8ff;
  }
  .objective :global(svg) {
    height: 16px;
    width: 16px;
  }
  .progress {
    background: #2e4457;
    width: 100%;
    height: 4px;
    border-radius: 3px;
    overflow: hidden;
  }
  .progress i {
    display: block;
    width: 100%;
    height: 100%;
    transform-origin: left;
    background: var(--accent);
  }
  @media (max-width: 720px), (max-height: 500px) {
    .mate .tag,
    .local.named:not(.down) .tag {
      --seat-size: 13px;
      --seat-font: 10px;
      padding: 2px 4px 2px 2px;
      gap: 3px;
    }
    .pilot-brackets {
      stroke-width: 1.8;
    }
    .pilot-brackets .rim {
      stroke-width: 3.6;
    }
    .tag {
      font-size: 10px;
      padding: 2px 4px;
      gap: 2px;
    }
    .tag span {
      max-width: 56px;
    }
    .anchor::after {
      transform: translate(-50%, 9px);
    }
    .boss-bearing .tag {
      padding: 3px 5px;
      font-size: 11px;
      gap: 3px;
    }
    .boss-bearing .tag :global(svg) {
      display: none;
    }
    .objective {
      font-size: 11px;
      bottom: calc(var(--safe-bottom) + 14px);
      padding: 6px 10px;
    }
  }
  @media (min-width: 541px) and (max-width: 594px) and (max-height: 360px) {
    .boss-bearing .tag {
      letter-spacing: 0;
      font-size: 10px;
      padding: 3px 2px;
      gap: 2px;
    }
    .boss-bearing:global(.edge) .tag::after {
      width: 10px;
      height: 10px;
    }
  }
  @media (max-width: 500px) and (orientation: portrait) {
    .objective {
      bottom: calc(var(--safe-bottom) + 4.9rem);
    }
  }
  @media (max-width: 430px), (max-height: 365px) {
    /* When pilots cluster on a small screen the nameplates can end up
       farther away than the next fighter. Keep the number at the ship and
       the full call sign in the roster and on off-screen direction tags. */
    .mate.compact:not(.edge) .tag {
      padding: 2px;
    }
    .mate.compact:not(.edge) .tag span {
      position: absolute;
      clip-path: inset(50%);
      width: 1px;
      height: 1px;
    }
  }
</style>
