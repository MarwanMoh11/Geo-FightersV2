<script lang="ts">
  import { uiState } from '../../core/UIState.svelte';
  import { getCharacter } from '../../core/CharacterRegistry';
  import Icon from '../Icon.svelte';
  import FighterArt from '../menu/FighterArt.svelte';

  let teammates = $derived(uiState.party.filter((p) => !p.isLocal));
  let transport = $derived(uiState.netTransport);
  let lost = $derived(uiState.networkStatus === 'reconnecting' || !!uiState.networkRecovery);
  // -1 means no measurement. A measured zero is rounded, not instant delivery.
  let rtt = $derived(transport === 'relay' ? uiState.relayRtt : uiState.netRtt);
  let latency = $derived(
    rtt >= 0 && Number.isFinite(rtt) ? (rtt < 1 ? '<1 ms' : Math.round(rtt) + ' ms') : '',
  );
  let path = $derived(
    transport === 'relay'
      ? 'Server relay'
      : transport === 'mixed'
        ? 'Direct and relayed peers'
        : uiState.netRelayed
          ? 'WebRTC over a TURN relay'
          : 'Peer-to-peer connection',
  );
</script>

<div class="squad tnum" role="group" aria-label="Party">
  <div
    class="net-chip"
    class:direct={!lost && transport === 'p2p' && !uiState.netRelayed}
    class:slow={lost || rtt > 150}
    title={path}
  >
    <Icon name="signal" />
    {#if lost}
      Reconnecting
    {:else}
      <span>{transport}{uiState.netRelayed && transport !== 'relay' ? ' · TURN' : ''}</span>
      {#if latency}<strong>{latency}</strong>{/if}
    {/if}
  </div>
  {#each teammates as mate (mate.connectionId)}
    {@const seat = mate.badge}
    {@const down = mate.dead || mate.hp <= 0}
    {@const reviving = down && mate.revivePct > 0}
    {@const pct = down ? mate.revivePct : mate.maxHp > 0 ? (mate.hp / mate.maxHp) * 100 : 0}
    <div
      class="mate"
      data-seat={seat.number}
      style:--seat-color={seat.color}
      class:dead={down}
      class:away={mate.away}
      class:reviving
      class:critical={!down && pct <= 30}
    >
      <div class="portrait"><FighterArt fighter={getCharacter(mate.character)} /></div>
      <div class="status">
        <div class="row">
          <b class="seat-number" role="img" aria-label="Seat {seat.number}">{seat.number}</b>
          <span class="mate-name" title={mate.name}>{mate.name}</span>
          <span class="mate-level">Lv {mate.level}</span>
          <span class="mate-kills"
            ><Icon name="skull" />{mate.kills}<span class="sr-only"> kills</span></span
          >
        </div>
        <div class="row">
          {#if mate.away}
            <span class="condition" role="status">Offline</span>
          {:else if down}
            <span class="condition">{reviving ? 'Reviving' : 'Down'}</span>
          {:else if mate.diving}
            <span class="condition diving">Cover dive</span>
          {/if}
          {#if !mate.away}
            <div class="meter">
              <div style:transform="scaleX({Math.max(0, Math.min(1, pct / 100))})"></div>
            </div>
            {#if reviving}
              <span class="number">{Math.round(mate.revivePct)}%</span>
            {:else if !down}
              <span class="number">{Math.ceil(mate.hp)}<span class="sr-only"> health</span></span>
            {/if}
          {/if}
        </div>
      </div>
    </div>
  {/each}
</div>

<style>
  .squad {
    color: #f6fbff;
    display: flex;
    flex-direction: column;
    align-items: start;
    gap: 0.34rem;
    max-width: var(--hud-wing);
    width: min(100%, 16.25rem);
    font: 700 0.77rem/1.12 var(--font-mono);
    font-variant-numeric: tabular-nums;
  }
  .net-chip,
  .mate {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 0.55rem;
    background: var(--hud-surface);
    border: var(--hud-border);
    border-radius: 0.55rem;
  }
  .net-chip {
    padding: 0.38rem 0.68rem;
    color: #ffcf75;
    text-transform: uppercase;
  }
  .net-chip strong {
    color: #edf5ff;
    white-space: nowrap;
    text-transform: none;
  }
  .net-chip.direct {
    color: #62f0c2;
  }
  .net-chip.slow {
    color: #ff8b95;
  }
  .net-chip :global(svg) {
    font-size: 1.16em;
  }
  .mate {
    --vital: #50ecc4;
    width: 100%;
    padding: 0.46rem 0.68rem;
  }
  .portrait {
    width: 2.7rem;
    height: 1.9rem;
    flex: none;
  }
  .status {
    display: flex;
    flex-direction: column;
    gap: 0.28rem;
    min-width: 0;
    flex: 1;
  }
  .row,
  .mate-kills {
    display: flex;
    align-items: center;
    gap: 0.46rem;
  }
  .mate-name {
    font: 750 0.84rem/1.15 var(--font-body);
    color: #f4f8ff;
    min-width: 0;
    flex: 1;
    text-overflow: ellipsis;
    white-space: nowrap;
    overflow: hidden;
  }
  .mate-kills,
  .mate-level {
    color: #c5d4e7;
    font-size: 0.73rem;
    gap: 0.23rem;
    white-space: nowrap;
  }
  .meter {
    height: 0.33rem;
    background: #2b3a56;
    overflow: hidden;
    border-radius: 2px;
    flex: 1;
  }
  .meter div {
    width: 100%;
    height: 100%;
    background: var(--vital);
    transform-origin: left;
    transition: transform 0.12s linear;
  }
  .dead .meter div {
    transition: none;
  }
  .condition,
  .number {
    color: var(--vital);
    text-transform: uppercase;
    font-size: 0.71rem;
    line-height: 1.1;
  }
  .dead,
  .critical {
    --vital: #ff849d;
  }
  .reviving {
    --vital: #ffd45d;
  }
  .away {
    --vital: #becde3;
  }
  .diving {
    color: #a5d9ff;
  }
  .away .portrait {
    opacity: 0.45;
  }
  @media (max-width: 1000px), (max-height: 595px) {
    .mate {
      --seat-size: 14px;
      --seat-font: 10px;
    }
    .squad {
      font-size: 0.68rem;
      gap: 0.22rem;
    }
    .mate,
    .net-chip {
      padding: 0.34rem 0.5rem;
    }
    .mate-name {
      font-size: 0.76rem;
    }
    .mate-kills,
    .mate-level,
    .number,
    .condition {
      font-size: 0.65rem;
    }
    .portrait {
      width: 1.9rem;
      height: 1.35rem;
    }
    .status {
      gap: 0.18rem;
    }
  }
  @media (max-width: 760px), (max-height: 465px) {
    .portrait,
    .mate-kills {
      display: none;
    }
    .mate,
    .net-chip {
      padding: 0.26rem 0.42rem;
      gap: 0.35rem;
      border-radius: 0.38rem;
    }
    .row {
      gap: 0.36rem;
    }
    .meter {
      height: 0.26rem;
    }
  }
  @media (max-height: 465px), (max-width: 540px) and (max-height: 635px) {
    .squad {
      width: min(100%, 12rem);
    }
    .mate {
      --seat-size: 13px;
      position: relative;
      padding-block: 0.26rem 0.4rem;
    }
    .status {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: center;
      gap: 0.28rem;
    }
    .meter {
      position: absolute;
      height: 3px;
      bottom: 2px;
      left: 0.42rem;
      right: 0.42rem;
    }
    .mate-level {
      display: none;
    }
    .condition {
      text-transform: none;
    }
    .mate-name {
      font-size: 0.69rem;
    }
    .number,
    .condition,
    .net-chip {
      font-size: 0.62rem;
    }
  }
</style>
