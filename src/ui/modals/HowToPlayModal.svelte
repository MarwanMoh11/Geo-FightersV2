<script lang="ts">
  import { uiState } from '../../core/UIState.svelte';
  import { playMenuClick } from '../../core/audio';
  import Modal from '../Modal.svelte';
  import Icon from '../Icon.svelte';
  import TutorialDemo from '../breach/TutorialDemo.svelte';
  import { tabKeys } from '../controls/tabKeys';
  import EnemyGuide from './EnemyGuide.svelte';

  const id = $props.id();
  const touch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const tabs = ['Controls', 'The run', 'Systems', 'Co-op', 'Enemies'];
  const pad = $derived(uiState.usingGamepad);
  const controls = $derived([
    [
      'WASD',
      'Drag',
      'Stick',
      pad
        ? 'Move and navigate with the left stick or D-pad.'
        : touch
          ? 'Drag anywhere to steer.'
          : 'Move with WASD or the arrow keys.',
    ],
    ['Space', 'Lightning', 'A', 'Use your fighter’s Overclock when the meter is full.'],
    ['E', 'Jack in', 'X', 'Start a hack at a data node.'],
    ['Q', 'Overclock', 'RB', 'Try a harder breach for better loot.'],
    ['F', 'Key', 'LB', 'Spend a skeleton key to skip the hack and dive for a basic reward.'],
    ['G', 'Ping', 'Y', 'Mark your position for the squad, even when down.'],
    [
      '1–9',
      'Tap a card',
      'A',
      pad
        ? 'Confirm a choice or select a card.'
        : touch
          ? 'Pick an upgrade or protocol.'
          : 'Pick a card by number, or use arrows and Enter.',
    ],
    ['P / Esc', 'Pause', 'Start', 'Pause a solo run or open the co-op menu.'],
    [
      'Esc',
      'Eject',
      'B',
      pad
        ? 'Go back in menus. Ejecting from a hack or dive forfeits its reward.'
        : 'Leave a hack or dive and forfeit its reward.',
    ],
  ]);

  const run = [
    [
      'magnet',
      'Gather blue XP shards',
      'Move close to pull them in. Fill the bar below health to level up and choose an upgrade.',
    ],
    [
      'bolt',
      'Charge Overclock',
      'Collecting XP fills the meter faster. Each fighter has a different ability.',
    ],
    [
      'box',
      'Evolve your gear',
      'Max a weapon and get its matching passive. Open an elite chest after 5:00 to evolve it. Check Evolutions for recipes.',
    ],
    [
      'signal',
      'Secure the uplink',
      'Stay in the green ring for five seconds to earn repairs, Overclock charge and credits.',
    ],
    [
      'lock',
      'Crack the Data Vault',
      'Move close to the gold padlock so your weapons target it. Empty its health ring within 18 seconds for credits and a chest.',
    ],
    ['warn', 'Clear the tracks', 'In The Pit, leave the flashing lane before the train passes.'],
    [
      'bolt',
      'Use the floor panels',
      'The cyan bolt doubles your fire rate. The purple cross heals you and speeds up both you and the swarm.',
    ],
    [
      'warn',
      'Lure enemies into leaks',
      'Red squares drain 12 HP per second. Kill enemies inside them for five times the credit drops. You can fire from outside.',
    ],
    [
      'skull',
      'Beat System Corruption',
      'The boss arrives at 8:00. Destroy it or survive to 10:00. Solo pilots can continue in Endless.',
    ],
    [
      'globe',
      'Unlock Data Core',
      'Win a run, then select the arena name on the main menu to switch maps. Leave red circles before orbital strikes hit.',
    ],
  ] as const;
  const systems = [
    [
      'unlock',
      'Hack a data node',
      'Stand at its door and choose Jack in. Beat one of these four challenges before time runs out.',
    ],
    [
      'target',
      'Survive the dive',
      'Finish the objective before Trace hits 100%. Destroy ICE enemies to reduce Trace. A lower Trace improves your payout.',
    ],
    [
      'chip',
      'Collect up to three exploits',
      'Win a vault dive at a bank, armory or stash den. For your second exploit, beat security 2 or higher at 80% Trace or less. For the third, do it at security 3.',
    ],
    [
      'gauge',
      'Raise Corruption',
      'Choose a higher setting in the fighter roster for tougher enemies, more XP and more credits to spend on permanent upgrades.',
    ],
  ] as const;
  const party = [
    [
      'friends',
      'Form a squad of 2–4',
      'Choose Play with friends and host a lobby. Share the invite link or four-character code. Guests join the host’s arena and Corruption level.',
    ],
    [
      'play',
      'Ready up',
      'Pick a fighter in the lobby. When all guests are ready, the host can start the run.',
    ],
    [
      'pause',
      'The arena stays live',
      'The squad keeps fighting while you choose upgrades. Your 15-second menu shield recharges as you play.',
    ],
    [
      'health',
      'Revive a pilot',
      'When down, drift to an ally or stop steering and ping to follow one automatically. Steer to cancel. Stay close for three seconds to revive at half health.',
    ],
    [
      'shield',
      'Defend the door',
      'While a teammate hacks or dives, keep enemies away from the door. Clear the area to recharge its shield.',
    ],
    [
      'signal',
      'Capture together',
      'More pilots in the green ring speed up the uplink. Completing it revives downed squadmates.',
    ],
  ] as const;
  const hacks = [
    ['crack', 'Crack Timer', 'Stop in the lit arc.'],
    ['cascade', 'Code Cascade', 'Repeat the symbols.'],
    ['route', 'Circuit Route', 'Connect both sides.'],
    ['runner', 'Grid Runner', 'Reach the green exit.'],
  ] as const;

  let active = $state(0);
  const sections = [run, systems, party];
  function select(index: number, tablist: HTMLElement) {
    active = index;
    tablist.closest('.menu-scroll')?.scrollTo({ top: 0 });
  }

  // A controller sends synthetic arrows, which have no native scroll action.
  // Let focus move to the tabs or footer when the reader reaches an edge.
  function scrollWithPad(e: KeyboardEvent & { currentTarget: HTMLDivElement }) {
    if (!pad || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    const body = e.currentTarget.closest<HTMLElement>('.menu-scroll');
    if (!body) return;
    const down = e.key === 'ArrowDown';
    if (down ? body.scrollTop + body.clientHeight >= body.scrollHeight - 1 : body.scrollTop <= 0)
      return;
    e.preventDefault();
    body.scrollTop += (down ? 1 : -1) * Math.min(96, body.clientHeight / 2);
  }

  function close() {
    uiState.showHowTo = false;
    active = 0;
  }
</script>

<Modal
  open={uiState.showHowTo}
  class="guide-dialog"
  title="How to play"
  size="lg"
  tone="cyan"
  backdropClose
  flush
  onclose={close}
>
  <div role="tablist" aria-label="How to play sections">
    {#each tabs as title, i (title)}
      <button
        id="{id}-tab-{i}"
        role="tab"
        aria-selected={active === i}
        aria-controls="{id}-content"
        tabindex={active === i ? 0 : -1}
        onclick={(e) => select(i, e.currentTarget)}
        onkeydown={tabKeys}>{title}</button
      >
    {/each}
  </div>

  <div
    id="{id}-content"
    role="tabpanel"
    tabindex="0"
    aria-labelledby="{id}-tab-{active}"
    onkeydown={scrollWithPad}
  >
    {#if active === 0}
      <div class="lead">
        <Icon name="target" />
        Aim and fire are automatic. Steer through gaps and collect blue XP shards.
      </div>
      <dl>
        {#each controls as [key, action, button, description] (action)}
          <div class="control">
            <dt>
              {#if pad}<kbd>{button}</kbd>{:else if touch}{action}{:else}<kbd>{key}</kbd>{/if}
            </dt>
            <dd>{description}</dd>
          </div>
        {/each}
        {#if pad}
          <div class="control">
            <dt><kbd>LB / RB</kbd></dt>
            <dd>Cycle through menu actions, including sliders and extra options.</dd>
          </div>
        {/if}
      </dl>
    {:else if active === 4}
      <EnemyGuide />
    {:else}
      {#each sections[active - 1] as [icon, title, description], i (title)}
        <section>
          <Icon name={icon} />
          <div>
            <h3>{title}</h3>
            <p>{description}</p>
          </div>
        </section>
        {#if active === 2 && i === 0}
          <div class="hacks">
            {#each hacks as [game, name, hint] (game)}
              <figure>
                <TutorialDemo {game} />
                <figcaption><b>{name}</b>{hint}</figcaption>
              </figure>
            {/each}
          </div>
        {/if}
      {/each}
    {/if}
  </div>

  {#snippet footer()}
    <button
      class="ui-btn primary"
      onclick={() => {
        playMenuClick();
        close();
      }}>Got it</button
    >
  {/snippet}
</Modal>

<style>
  :global(.guide-dialog .panel.size-lg) {
    max-width: 636px;
  }
  :global(.guide-dialog .head) {
    padding-block: 14px;
  }
  :global(.guide-dialog .ui-head) {
    align-items: center;
  }
  [role='tablist'] {
    position: sticky;
    top: 0;
    z-index: 1;
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    background: #101c31;
    padding-inline: var(--gutter);
    box-shadow: inset 0 -1px #293d58;
  }
  [role='tab'] {
    min-height: 48px;
    background: none;
    border: 0;
    border-bottom: 3px solid transparent;
    color: #b8cae3;
    font: 800 14px/1 var(--font-body);
    white-space: nowrap;
    cursor: pointer;
    touch-action: manipulation;
  }
  [role='tab']:hover {
    color: white;
  }
  [role='tab'][aria-selected='true'] {
    color: #6af2ff;
    background: linear-gradient(transparent, #1ce6ff18);
    border-bottom-color: #44e5ff;
  }
  [role='tab']:focus-visible,
  [role='tabpanel']:focus-visible {
    outline: 2px solid #a7faff;
    outline-offset: -3px;
  }
  [role='tabpanel'] {
    color: #c1d2e9;
    font: 500 14px/1.42 var(--font-body);
    min-height: min(450px, 60dvh);
    padding: 8px var(--gutter) 14px;
    scroll-margin-top: 48px;
  }
  .lead,
  section {
    display: flex;
    align-items: start;
    gap: 13px;
    padding-block: 11px;
  }
  .lead :global(svg),
  section :global(svg) {
    width: 20px;
    height: 20px;
    flex: none;
    color: #63defb;
  }
  .lead {
    color: #c6f8ff;
    background: #10344b87;
    border: 1px solid #28536e;
    border-radius: 10px;
    margin: 8px 0;
    padding-inline: 12px;
    align-items: center;
    font-weight: 700;
  }
  dl,
  dd,
  p,
  h3,
  figure {
    margin: 0;
  }
  .control {
    display: grid;
    grid-template-columns: 92px 1fr;
    align-items: center;
    padding: 9px 0;
    min-height: 41px;
  }
  .control + .control,
  section + section {
    border-top: 1px solid #31496880;
  }
  dt,
  h3,
  b {
    color: #f2f6ff;
    font-weight: 800;
  }
  kbd {
    font: 800 13px/1.3 var(--font-mono);
    color: #dfebff;
    border-radius: 5px;
    padding: 3px 7px;
    background: #142640;
    box-shadow:
      inset 0 0 0 1px #3c5476,
      0 2px #020713;
  }
  h3 {
    font-size: 15px;
    line-height: 1.3;
    margin-bottom: 3px;
  }
  .hacks {
    --bcolor: #50e4ff;
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 7px;
    padding-bottom: 4px;
  }
  figure {
    min-width: 0;
    background: #0b192f;
    border: 1px solid #243958;
    border-radius: 10px;
    padding: 8px 4px;
    text-align: center;
    font-size: 12px;
  }
  figure :global(.stage) {
    max-width: 96px;
  }
  figure :global(.route .conduit) {
    width: 22px;
    height: 22px;
  }
  b {
    display: block;
    font-size: 13px;
  }
  @media (max-width: 530px) {
    .hacks {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    [role='tablist'] {
      padding-inline: 6px;
    }
    [role='tab'] {
      font-size: 13px;
      padding: 0;
    }
    [role='tabpanel'] {
      font-size: 13px;
    }
    .lead,
    section {
      gap: 9px;
    }
    .control {
      grid-template-columns: 84px 1fr;
    }
  }
  @media (max-width: 380px) {
    [role='tablist'] {
      grid-template-columns: 1.09fr 1fr 1.08fr 0.82fr 1.08fr;
      padding-inline: 2px;
    }
    [role='tab'] {
      font-size: 12px;
      letter-spacing: -0.015em;
    }
  }
  @media (max-height: 520px) and (orientation: landscape) {
    :global(.guide-dialog .head) {
      padding-block: 3px;
    }
    :global(.guide-dialog .ui-title) {
      font-size: 19px;
    }
    :global(.guide-dialog .grab),
    :global(.guide-dialog .foot) {
      display: none;
    }
    [role='tabpanel'] {
      font-size: 13px;
      padding-block: 4px max(8px, var(--safe-bottom));
    }
    [role='tab'] {
      min-height: 44px;
    }
    .control {
      padding-block: 6px;
      min-height: 34px;
    }
  }
</style>
