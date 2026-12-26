<script lang="ts">
  import { uiState, saveLocal } from '../core/UIState.svelte.ts';
  import Icon from './Icon.svelte';
  import { playMenuClick } from '../core/audio';
  import { haptics } from '../core/haptics';

  const isTouch =
    typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);

  interface Step {
    art: 'move' | 'auto' | 'xp';
    title: string;
    body: string;
  }

  const pad = $derived(uiState.usingGamepad);
  const steps = $derived<Step[]>([
    {
      art: 'move',
      title: pad ? 'Steer through gaps' : isTouch ? 'Drag to move' : 'WASD to move',
      body: pad
        ? 'Use the left stick or D-pad to steer clear of the swarm.'
        : isTouch
          ? 'Drag anywhere on the arena. Your fighter follows your thumb.'
          : 'Use WASD or the arrow keys. Steer through gaps in the swarm.',
    },
    {
      art: 'auto',
      title: 'Weapons fire automatically',
      body: pad
        ? 'Dodge enemy shots. Press A to use Overclock when the meter is full.'
        : 'Circle the enemies and dodge their shots. Your weapons handle the aiming.',
    },
    {
      art: 'xp',
      title: 'Collect blue XP shards',
      body: pad
        ? 'Fill the blue bar to level up. Browse with the D-pad and press A to choose.'
        : 'Fill the blue bar under your health to level up. Choose a weapon or upgrade.',
    },
  ]);

  let index = $state(0);
  let last = $derived(index === steps.length - 1);

  let card = $state<HTMLDivElement>();
  let primary = $state<HTMLButtonElement>();

  $effect(() => {
    if (!uiState.showOnboarding) return;
    index = 0;
    primary?.focus({ preventScroll: true });
  });

  function goTo(step: number) {
    playMenuClick();
    haptics.select();
    index = step;
  }
  function next() {
    if (last) dismiss();
    else goTo(index + 1);
  }
  function back() {
    if (index > 0) goTo(index - 1);
  }

  function dismiss() {
    // Hide FIRST: on older iOS Safari a storage throw here left this
    // full-screen overlay permanently stuck over the game, eating every tap
    uiState.showOnboarding = false;
    playMenuClick();
    haptics.select();
    saveLocal('geo_onboarded', '1');
  }

  function onKeydown(e: KeyboardEvent) {
    if (!uiState.showOnboarding || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Tab' && card) {
      const items = card.querySelectorAll('button');
      const target = e.shiftKey ? 0 : items.length - 1;
      if (document.activeElement === items[target] || !card.contains(document.activeElement)) {
        e.preventDefault();
        items[e.shiftKey ? items.length - 1 : 0]?.focus();
      }
      return;
    }
    if (!['ArrowRight', 'ArrowLeft', 'Escape', 'Enter', ' '].includes(e.key)) return;
    if (e.repeat) {
      e.preventDefault();
      return;
    }
    if ((e.key === 'Enter' || e.key === ' ') && e.target instanceof HTMLButtonElement) return;
    e.preventDefault();
    if (e.key === 'ArrowLeft') back();
    else if (e.key === 'Escape') dismiss();
    else next();
  }
  /* Swipe between steps — the gesture the layout already implies. */
  let touchStartX = 0;
  let touchStartY = 0;
  function onTouchStart(e: TouchEvent) {
    touchStartX = e.changedTouches[0].clientX;
    touchStartY = e.changedTouches[0].clientY;
  }
  function onTouchEnd(e: TouchEvent) {
    const dx = e.changedTouches[0].clientX - touchStartX;
    if (Math.abs(e.changedTouches[0].clientY - touchStartY) > Math.abs(dx)) return;
    if (dx < -45) next();
    else if (dx > 45) back();
  }
</script>

<svelte:window onkeydown={onKeydown} />

{#if uiState.showOnboarding}
  <div id="onboarding">
    <div
      class="onb-card"
      bind:this={card}
      ontouchstart={onTouchStart}
      ontouchend={onTouchEnd}
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-label="How to play"
    >
      <header>
        <span><Icon name="target" />Flight briefing · {index + 1} / 3</span>
        <button class="onb-skip" onclick={dismiss}>Skip</button>
      </header>

      {#key index}
        <div class="onb-body">
          <!-- Diagrams, not decoration: each one shows the exact thing the
               sentence beside it is describing. -->
          <div class="onb-art" aria-hidden="true">
            {#if steps[index].art === 'move'}
              <svg viewBox="0 0 120 90">
                {#if !isTouch && !pad}
                  {#each ['W', 'A', 'S', 'D'] as key, i}
                    <g
                      transform={`translate(${i === 0 ? 40 : 12 + (i - 1) * 28} ${i === 0 ? 16 : 44})`}
                    >
                      <rect
                        width="24"
                        height="24"
                        rx="5"
                        fill={i === 0 ? '#67ecff' : '#182c4d'}
                        stroke="#63dcfa"
                      />
                      <text
                        x="12"
                        y="17"
                        text-anchor="middle"
                        font-size="13"
                        font-weight="800"
                        fill={i === 0 ? '#051327' : 'white'}>{key}</text
                      >
                    </g>
                  {/each}
                {:else}
                  <circle class="ring" cx="42" cy="52" r="24" />
                  <path class="trail" d="M42 52 L56 44" />
                  <circle class="knob" cx="56" cy="44" r="11" />
                  <circle class="ghost" cx="56" cy="44" r="13" />
                {/if}
                <path class="ship" d="M104 30 114 46 104 42 94 46Z" />
                {#if isTouch || pad}<path class="arrow" d="M74 42 h14 m-4 -4 l4 4 -4 4" />{/if}
              </svg>
            {:else if steps[index].art === 'auto'}
              <svg viewBox="0 0 120 90">
                <path class="ship" d="M30 45 l10 9 -10 9 -10 -9z" />
                <path class="beam" d="M42 52 H86" />
                <path class="beam b2" d="M42 48 L84 28" />
                <circle class="foe" cx="92" cy="52" r="7" />
                <circle class="foe" cx="90" cy="25" r="6" />
                <circle class="spark" cx="92" cy="52" r="12" />
              </svg>
            {:else}
              <svg viewBox="0 0 120 90">
                <path class="ship" d="M34 50 l10 9 -10 9 -10 -9z" />
                <path class="shard" d="M70 30 l6 9 -6 9 -6 -9z" />
                <path class="shard s2" d="M92 46 l5 7 -5 7 -5 -7z" />
                <path class="pull" d="M62 48 H46" />
                <rect class="bar-bg" x="24" y="72" width="72" height="6" rx="3" />
                <rect class="bar-fill" x="24" y="72" width="48" height="6" rx="3" />
              </svg>
            {/if}
          </div>

          <div class="copy" role="status">
            <h2>{steps[index].title}</h2>
            <p>{steps[index].body}</p>
          </div>
        </div>
      {/key}

      <footer>
        <div class="onb-dots" role="group" aria-label="Briefing steps">
          {#each steps as _, i (i)}
            <button
              class="onb-dot"
              class:on={i === index}
              aria-pressed={i === index}
              aria-label="Step {i + 1}, {steps[i].title}"
              onclick={() => goTo(i)}
            ></button>
          {/each}
        </div>

        <button class="ui-btn primary" bind:this={primary} onclick={next}>
          {last ? 'Enter the arena' : 'Next'}
          {#if pad}<kbd class="kbd" aria-hidden="true">A</kbd>{:else}<Icon name="arrow" />{/if}
        </button>
      </footer>
    </div>
  </div>
{/if}

<style>
  #onboarding {
    position: fixed;
    inset: 0;
    z-index: var(--z-onboarding);
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(4, 6, 15, 0.82);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    padding: var(--pad-top) var(--pad-right) var(--pad-bottom) var(--pad-left);
    pointer-events: auto;
  }

  .onb-card {
    width: min(100%, 416px);
    max-height: 100%;
    overflow: auto;
    touch-action: pan-y;
    overscroll-behavior: contain;
    color: #f1f8ff;
    background: linear-gradient(150deg, #112842, #071229 70%);
    box-shadow: 0 20px 80px #030818a6;
    border: 1px solid #33587a;
    border-radius: 22px;
    padding: 14px 22px 22px;
    display: grid;
    gap: 17px;
  }
  header,
  header span,
  footer,
  .onb-dots {
    display: flex;
    align-items: center;
  }
  header,
  footer {
    justify-content: space-between;
    gap: 8px;
  }
  header span {
    gap: 7px;
    color: #7eeaff;
    text-transform: uppercase;
    font: 800 12px/1.3 var(--font-mono);
    letter-spacing: 0.055em;
  }
  header :global(svg),
  footer :global(svg) {
    width: 17px;
    height: 17px;
  }
  .onb-skip {
    background: transparent;
    border: 0;
    color: #c7d8f1;
    font: 700 14px/1 var(--font-body);
    cursor: pointer;
    min-height: 44px;
    padding: 0 8px;
  }
  .onb-body {
    display: grid;
    align-items: center;
    gap: 18px;
    text-align: center;
  }
  .onb-art {
    display: grid;
    place-items: center;
    border-radius: 14px;
    overflow: hidden;
    border: 1px solid #20446c;
    background:
      radial-gradient(ellipse at center, #12365480, #061022ae),
      linear-gradient(#44679438 1px, transparent 1px) 0 0/26px 26px,
      linear-gradient(90deg, #44679438 1px, transparent 1px) 0 0/26px 26px;
  }
  .onb-art svg {
    width: min(78%, 220px);
    max-height: 25vh;
    overflow: visible;
  }
  h2 {
    margin: 0;
    font: 850 clamp(18px, 4vw, 22px)/1.24 var(--font-heading);
    text-wrap: balance;
  }
  p {
    margin: 9px 0 0;
    font: 530 15px/1.5 var(--font-body);
    color: #c8d9ed;
    text-wrap: balance;
  }
  .ui-btn {
    gap: 9px;
    min-height: 48px;
    padding-inline: 18px;
    font-size: 14px;
  }
  .onb-dot {
    background: transparent;
    border: 0;
    width: 32px;
    height: 44px;
    padding: 0 3px;
    cursor: pointer;
  }
  .onb-dot::before {
    display: block;
    content: '';
    width: 100%;
    height: 4px;
    border-radius: 2px;
    background: #314663;
  }
  .onb-dot.on::before {
    background: #72edff;
  }
  button:focus-visible {
    outline: 2px solid white;
    outline-offset: 2px;
  }
  @media (max-width: 370px) {
    .onb-card {
      padding: 10px 14px 14px;
      gap: 13px;
    }
    .onb-dot {
      width: 24px;
    }
    .ui-btn {
      font-size: 13px;
      padding-inline: 10px;
    }
    p {
      font-size: 14px;
    }
  }
  @media (orientation: landscape) and (max-height: 560px) {
    #onboarding {
      padding: calc(var(--safe-top) + 8px) calc(var(--safe-right) + 10px)
        calc(var(--safe-bottom) + 8px) calc(var(--safe-left) + 10px);
    }
    .onb-card {
      width: min(100%, 590px);
      padding: 6px 18px 14px;
      gap: 8px;
      border-radius: 16px;
    }
    .onb-body {
      grid-template-columns: 36% 1fr;
      text-align: left;
    }
    .onb-art svg {
      width: 90%;
      max-height: 38vh;
    }
    .copy {
      padding-right: 5px;
    }
    p {
      font-size: 14px;
      line-height: 1.4;
      text-wrap: pretty;
    }
    h2 {
      font-size: 19px;
    }
    .ui-btn {
      min-height: 44px;
    }
  }

  /* Shared diagram vocabulary */
  .ring {
    fill: rgba(255, 255, 255, 0.04);
    stroke: rgba(255, 255, 255, 0.22);
    stroke-width: 1.5;
  }
  .knob {
    fill: var(--color-primary);
    filter: drop-shadow(0 0 6px rgba(54, 230, 255, 0.9));
    animation: knob-drift 2.6s ease-in-out infinite;
  }
  @keyframes knob-drift {
    0%,
    100% {
      transform: translate(0, 0);
    }
    50% {
      transform: translate(-12px, 10px);
    }
  }
  .trail {
    stroke: rgba(54, 230, 255, 0.5);
    stroke-width: 1.5;
    stroke-dasharray: 3 3;
  }
  /* Ghost finger — the shared "touch here" mark used by every tutorial */
  .ghost {
    fill: rgba(255, 255, 255, 0.55);
    stroke: rgba(255, 255, 255, 0.9);
    stroke-width: 1.2;
    animation: knob-drift 2.6s ease-in-out infinite;
  }
  .ship {
    fill: var(--color-text-main);
    filter: drop-shadow(0 0 6px rgba(234, 242, 255, 0.5));
  }
  .arrow {
    stroke: var(--color-text-dim);
    stroke-width: 1.6;
    fill: none;
    stroke-linecap: round;
  }
  .beam {
    stroke: var(--color-primary);
    stroke-width: 2.5;
    stroke-linecap: round;
    filter: drop-shadow(0 0 5px rgba(54, 230, 255, 0.9));
    animation: beam-fire 1.1s ease-out infinite;
  }
  .beam.b2 {
    animation-delay: 0.45s;
  }
  @keyframes beam-fire {
    0% {
      opacity: 0;
      stroke-dasharray: 4 60;
      stroke-dashoffset: 60;
    }
    30% {
      opacity: 1;
    }
    100% {
      opacity: 0.15;
      stroke-dashoffset: 0;
      stroke-dasharray: 60 0;
    }
  }
  .foe {
    fill: var(--color-secondary);
    opacity: 0.9;
  }
  .spark {
    fill: none;
    stroke: var(--color-secondary);
    stroke-width: 1.5;
    opacity: 0;
    animation: spark-pop 1.1s ease-out infinite;
  }
  @keyframes spark-pop {
    0%,
    40% {
      opacity: 0;
      r: 7;
    }
    60% {
      opacity: 0.8;
    }
    100% {
      opacity: 0;
      r: 15;
    }
  }
  .shard {
    fill: #62c6ff;
    filter: drop-shadow(0 0 5px rgba(54, 172, 255, 0.9));
    animation: shard-pull 2s ease-in infinite;
  }
  .shard.s2 {
    animation-delay: 0.7s;
  }
  @keyframes shard-pull {
    0% {
      transform: translate(0, 0);
      opacity: 1;
    }
    70% {
      transform: translate(-34px, 12px);
      opacity: 1;
    }
    100% {
      transform: translate(-40px, 14px);
      opacity: 0;
    }
  }
  .pull {
    stroke: rgba(54, 172, 255, 0.4);
    stroke-width: 1.4;
    stroke-dasharray: 3 4;
  }
  .bar-bg {
    fill: rgba(255, 255, 255, 0.1);
  }
  .bar-fill {
    fill: #62c6ff;
    animation: bar-grow 2.6s ease-in-out infinite;
  }
  @keyframes bar-grow {
    0% {
      width: 20px;
    }
    70% {
      width: 72px;
    }
    100% {
      width: 72px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .knob,
    .ghost,
    .beam,
    .spark,
    .shard,
    .bar-fill {
      animation: none;
    }
  }
</style>
