<script lang="ts">
  import type { EnemyType } from '../../core/enemyTypes';
  import Icon from '../Icon.svelte';
  import EnemyPortrait from './EnemyPortrait.svelte';

  // First scheduled appearances in SpawnTimeline. Repeated waves and
  // reinforcements can bring the same threat back later in the run.
  const threats = [
    ['virus', 'Virus', '0:00', 'Fast but fragile. Cut a gap in the ring before it closes.'],
    [
      'glitch',
      'Glitch',
      '1:00',
      'Blinks forward in short jumps. Leave extra space when passing a line.',
    ],
    [
      'enforcer',
      'Enforcer',
      '1:30',
      'Blocks shots from the front. Circle past its shield to hit the sides or back.',
    ],
    [
      'warden',
      'Warden',
      '2:00',
      'Phases out for one second. Your shots miss, but you can slip through safely.',
    ],
    [
      'firewall',
      'Firewall',
      '3:00',
      'Slow and tough. Skirt the ends of the gate to keep an escape route open.',
    ],
    ['spitter', 'Spitter', '3:00', 'Aims ahead of you. Change direction as it lunges.'],
    [
      'hydra',
      'Proxy Hydra',
      '3:00',
      'Fires a three-shot fan. Move between the marked lanes. Drops one epic chest.',
    ],
    [
      'colossus',
      'Colossus',
      '3:30',
      'Summons four Viruses at a time. Keep your distance as they spread out.',
    ],
    [
      'stalker',
      'Stalker',
      '5:00',
      'Shrinks as it winds up. Sidestep its straight dash, then attack as it recovers.',
    ],
    ['weaver', 'Weaver', '5:05', 'Shields nearby common enemies. Take out the haloed orb first.'],
    [
      'overseer',
      'Overseer',
      '7:00',
      'Fires an eight-way burst. Move between the marked lanes. Drops two epic chests.',
    ],
    [
      'boss',
      'System Corruption',
      '8:00',
      'Dodge between 12 dashed lanes. Get outside the purple ring before the shockwave.',
    ],
  ] as const satisfies readonly (readonly [EnemyType | 'boss', string, string, string])[];
</script>

<div class="schedule">
  <Icon name="timer" />
  First appearance
  <small>{threats.length} enemies</small>
</div>
<ul aria-label="Enemies by first appearance">
  {#each threats as [kind, name, time, tip] (kind)}
    <li>
      <EnemyPortrait {kind} />
      <div>
        <div class="heading">
          <h3>{name}</h3>
          <span class:major={kind === 'hydra' || kind === 'overseer' || kind === 'boss'}
            >{time}</span
          >
        </div>
        <p>{tip}</p>
      </div>
    </li>
  {/each}
</ul>

<style>
  .schedule {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-block: 10px 2px;
    color: #83def9;
    font: 700 11px/1.4 var(--font-mono);
    text-transform: uppercase;
    letter-spacing: 0.09em;
  }
  .schedule::after {
    content: '';
    height: 1px;
    background: #2b435f;
    flex: 1;
    margin-inline: 4px;
  }
  small {
    order: 1;
    color: #9fbedf;
    font-size: inherit;
    letter-spacing: 0.04em;
  }
  .schedule :global(svg) {
    width: 16px;
    height: 16px;
  }
  ul {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 22px;
    padding: 0;
    margin: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: min(27%, 78px) minmax(0, 1fr);
    align-items: center;
    gap: 11px;
    padding-block: 13px;
  }
  li:nth-child(n + 3) {
    border-top: 1px solid #31496880;
  }
  .heading {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 2px 7px;
  }
  h3,
  p {
    margin: 0;
  }
  h3 {
    font: 800 15px/1.25 var(--font-body);
    color: #f6f9ff;
    letter-spacing: -0.02em;
  }
  span {
    font: 700 12px/1.3 var(--font-mono);
    color: #9fbedf;
  }
  span.major {
    color: #ffdc82;
  }
  p {
    font: 500 13px/1.42 var(--font-body);
    color: #c6d5ed;
    margin-top: 4px;
    text-wrap: pretty;
  }
  @media (max-width: 610px) {
    ul {
      grid-template-columns: minmax(0, 1fr);
    }
    li {
      padding-block: 10px;
      grid-template-columns: min(25%, 82px) minmax(0, 1fr);
    }
    li + li {
      border-top: 1px solid #31496880;
    }
  }
</style>
