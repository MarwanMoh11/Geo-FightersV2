<script lang="ts">
  import type { CharacterDef } from '../../core/CharacterRegistry';

  // Hangar portraits echo the silhouettes and equipment in buildPlayerRig.
  // Static vectors keep the menu independent of Rapier and a second 3D context.
  let { fighter }: { fighter: CharacterDef } = $props();
  const id = $props.id();
  const light = `url(#${id}-light)`;
  const heat = `url(#${id}-heat)`;
  const hull = `url(#${id}-hull)`;
  const edge = `url(#${id}-edge)`;
  let color = $derived(`#${fighter.color.toString(16).padStart(6, '0')}`);
</script>

<svg viewBox="-200 -130 400 260" fill="none" aria-hidden="true" style:color>
  <defs>
    <linearGradient id="{id}-hull" x1="0" x2=".35" y1="0" y2="1">
      <stop stop-color="#fcffff" />
      <stop offset=".4" stop-color="#c8e7ff" />
      <stop offset=".75" stop-color="#778bb7" />
      <stop offset="1" stop-color="#42517d" />
    </linearGradient>
    <linearGradient id="{id}-edge" x1="0" x2=".7" y1="0" y2="1">
      <stop stop-color="#fff" />
      <stop offset=".38" stop-color="currentColor" />
      <stop offset="1" stop-color="currentColor" stop-opacity=".18" />
    </linearGradient>
    <linearGradient id="{id}-heat" x1="0" x2="0" y1="0" y2="1">
      <stop stop-color="white" />
      <stop offset=".25" stop-color="currentColor" />
      <stop offset="1" stop-color="currentColor" stop-opacity="0" />
    </linearGradient>
    <radialGradient id="{id}-light">
      <stop stop-color="#fff" />
      <stop offset=".12" stop-color="currentColor" />
      <stop offset=".42" stop-color="currentColor" stop-opacity=".38" />
      <stop offset="1" stop-color="currentColor" stop-opacity="0" />
    </radialGradient>
  </defs>

  {#snippet engine(x: number, y: number, scale = 1)}
    <g transform="translate({x} {y}) scale({scale})">
      <ellipse cy="20" rx="32" ry="61" fill={light} opacity=".85" />
      <path d="M-15 0H15L5 78l-5 32-5-32Z" fill={heat} />
      <path d="M-7 0H7L0 50Z" fill="#fff" opacity=".9" />
      <path d="M-19 -36H19L15 2H-15Z" fill="#141c35" stroke="#546382" stroke-width="2" />
      <path d="M-18 -34H-8L-10 -4H-15Z" fill={hull} />
      <path d="M-14 -2H14L11 4H-11Z" fill="currentColor" />
      <path d="M-11 1H11" stroke="#fff" stroke-width="2" />
    </g>
  {/snippet}

  {#snippet core(scale = 1)}
    <g transform="scale({scale})">
      <path
        d="M0-82 33-37 48 14 28 56H-28L-48 14-33-37Z"
        fill="#0a1024"
        stroke="#6c80a7"
        stroke-width="1.25"
      />
      <path d="M0-82 0 6-32-36Z" fill="#e6f7ff" />
      <path d="M0-82 33-37 0 6Z" fill="#6e87ab" />
      <path d="M0-76 6-50 0-35-7-51Z" fill="currentColor" />
      {#each [-1, 1] as side}
        <g transform="scale({side} 1)">
          <path d="M13-36 37-29 51 12 26 46H18L34 8Z" fill={hull} />
          <path d="M37-29 51 12 34 8Z" fill="#253b5a" />
          <path d="M33 15 12 45 6 44 28 13Z" fill="currentColor" />
          <path d="M27 27 16 42" stroke="white" stroke-width="1.4" />
        </g>
      {/each}
      <path
        d="M0-50 27-19 25 8 0 33-25 8-27-19Z"
        fill="#0b1629"
        stroke="currentColor"
        stroke-width="2.5"
      />
      <path d="M0-45 22-17 0-5-22-17Z" fill={edge} />
      <path d="M0-5 22-17 19 6 0 24Z" fill="currentColor" opacity=".5" />
      <path d="M0-5-22-17-19 6 0 24Z" fill="currentColor" opacity=".22" />
      <path d="M0-41 14-20 0-10-14-20Z" fill="#f0ffff" />
      <path d="M-16 2 0 11 16 2 0 17Z" fill="currentColor" />
      <path d="M-9 47H9L5 61H-5Z" fill="#536887" />
      <circle cy="-16" r="62" fill={light} opacity=".5" />
      <path d="M0-45 2-21 24-19 2-17 0-2-2-17-24-19-2-21Z" fill="white" />
    </g>
  {/snippet}

  {#if fighter.id === 'nova'}
    <circle r="113" fill={light} opacity=".7" />
    {#each [-1, 1] as side}
      {@render engine(side * 27, 40, 0.7)}
      <ellipse
        rx="145"
        ry="50"
        transform="rotate({side * 31})"
        stroke="currentColor"
        stroke-width="4"
      />
      <ellipse
        rx="152"
        ry="55"
        transform="rotate({side * 31})"
        stroke="currentColor"
        stroke-width="1"
        stroke-dasharray="3 8"
      />
      <g transform="translate({side * 137} 0)">
        <path d="M0-48 26 0 0 48-26 0Z" fill="#291a4c" stroke="currentColor" stroke-width="3" />
        <path d="M0-48 0 48-26 0Z" fill={edge} />
        <path d="M0-21 9 0 0 21-9 0Z" fill="white" />
      </g>
    {/each}
    <circle r="76" fill="#151836" stroke={hull} stroke-width="6" />
    <circle r="63" stroke="currentColor" stroke-width="5" stroke-dasharray="39 10.5" />
    <path d="M0-54 46-27 46 27 0 54-46 27-46-27Z" fill={edge} />
    <path d="M0-54 0 54-46 27 46-27 46 27-46-27Z" fill="currentColor" />
    <circle r="45" fill={light} />
    <path d="M-32 0-7-6 0-37 7-6 32 0 7 6 0 37-7 6Z" fill="white" />
  {:else if fighter.id === 'byte'}
    {#each [-1, 1] as side}
      {@render engine(side * 22, 52, 0.7)}
      <g transform="scale({side} 1)">
        <path d="M45-8H86V8H45Z" fill={hull} />
        <path d="M70-44H175L163 45H70Z" fill="#202b54" stroke="#aecdf2" stroke-width="3" />
        <path d="M76-38H168L157 39H76Z" stroke="currentColor" stroke-width="3" />
        <path
          d="M76-16H165M76 13H161M101-38V39M122-38V39M146-38 143 39"
          stroke="#8098ca"
          stroke-width="2"
        />
        <path d="M77-4H164L161 5H77Z" fill="currentColor" />
        {#each [-1, 1] as up}
          <g transform="translate({90 * up} {side * 80}) rotate({side * 23})">
            <rect
              x="-11"
              y="-11"
              width="22"
              height="22"
              fill="#704515"
              stroke="currentColor"
              stroke-width="3"
            />
            <rect x="-6" y="-6" width="12" height="12" fill={hull} />
          </g>
        {/each}
      </g>
    {/each}
    <path
      d="M-23-58H23L58-23V23L23 58H-23L-58 23V-23Z"
      fill={hull}
      stroke="currentColor"
      stroke-width="5"
    />
    <circle r="47" fill="#141626" />
    <circle r="33" fill="#394365" stroke="currentColor" stroke-width="4" />
    <path d="M-27 11 0-82 27 11Z" fill={edge} />
    <path d="M0-82V-101" stroke="currentColor" stroke-width="4" />
    <circle cy="-102" r="16" fill={light} />
    <circle cy="-102" r="4.5" fill="white" />
    <circle cy="9" r="17" fill={light} />
  {:else if fighter.id === 'titan' || fighter.id === 'rail'}
    {@const heavy = fighter.id === 'titan'}
    {#each [-1, 1] as side}
      {@render engine(side * 38, 57, 1.15)}
      <g transform="scale({side} 1)">
        <path
          d="M22-44H101L151-19V44L127 60H22Z"
          fill="#131b2c"
          stroke="#63779e"
          stroke-width="3"
        />
        <path d="M58-48H108L148-24V32L125 46H58Z" fill={hull} />
        <path d="M123-35 148-24V32L123 46Z" fill="#344267" />
        <path d="M65-41H101L115-20V28H65Z" fill="#273345" />
        <path d="M106-35 106 25 68 25 68 18H98V-35Z" fill="currentColor" />
        <path d="M74-28H91M74-15H91M74-2H91" stroke="#8296af" stroke-width="5" />
        <path d="M133-27 148-20V24L133 35Z" fill="currentColor" />
        {#if heavy}
          <path d="M62-9V-79H88V-9Z" fill="#232b47" stroke={hull} stroke-width="3" />
          <path d="M55-89H95V-69H55Z" fill={hull} />
          <path d="M59-85H91" stroke="currentColor" stroke-width="6" />
        {:else}
          <path d="M110-24 185-13 173 23 112 30Z" fill="#485777" stroke={hull} stroke-width="3" />
          <path d="M174-14 164 22" stroke="currentColor" stroke-width="6" />
        {/if}
      </g>
    {/each}
    {@render core(1.13)}
    {#if !heavy}
      {#each [-1, 1] as side}
        <g transform="translate({side * 14} 0)">
          <path d="M-7-112H7V-8H-7Z" fill="#132438" stroke={hull} stroke-width="4" />
          <path d="M0-105V-13" stroke="currentColor" stroke-width="4" />
          <path d="M-10-115H10V-99H-10Z" fill={hull} />
        </g>
      {/each}
    {/if}
  {:else}
    {@const blade = fighter.id === 'lash'}
    {@const ghost = fighter.id === 'ghost'}
    {#if blade || ghost}
      {@render engine(0, 43, 1.25)}
    {/if}
    {#each [-1, 1] as side}
      <g transform="scale({side} 1)">
        {#if blade}
          <path d="M15-12 67-2 126-46 157-104 148-14 78 41 39 36Z" fill={hull} />
          <path d="M67-2 126-46 157-104 135-30 82 11Z" fill="currentColor" />
          <path d="M15-9 79 14 134-29 72 35 39 31Z" fill="#1c213e" />
          <path d="M57 24 108-3 66 48Z" fill="currentColor" />
          <path d="M31-3 40-107 49-7Z" fill={edge} />
          <path d="M6 24 35 77 18 40Z" fill={hull} />
        {:else if ghost}
          <path
            d="M0-116 29-37 145 59 132 86 16 41 0 84Z"
            fill={edge}
            opacity=".6"
            stroke="currentColor"
            stroke-width="2"
          />
          <path d="M20-52 145 59 52 14Z" fill={hull} />
          <path d="M27 44 125 77 53 36Z" fill="currentColor" />
          <path d="M0-116 18-44 8 58Z" fill="white" />
        {:else}
          {@const asymmetric = fighter.id === 'flux' && side === 1}
          {@render engine(asymmetric ? 43 : 62, 43, asymmetric ? 0.85 : 0.95)}
          <g transform={asymmetric ? 'scale(.65 -1)' : undefined}>
            <!-- Wing roots, swept plates, and the small wingtip emitters. -->
            <path
              d="M18-39 62-23 86-8 172 46 158 80 110 58 70 36 25 40Z"
              fill="#091428"
              stroke="#3a5078"
              stroke-width="2.5"
            />
            <path d="M26-37 77-19 162 31 182 71 148 60 97 20 42 14Z" fill={hull} />
            <path d="M33-29 76-14 128 18 73 3 48 10Z" fill="#5c7097" />
            <path d="M70-22 160 30 124 17Z" fill="#eafaff" />
            <path
              d="M45-24 72-33 92-7 86 28 48 38 31 16Z"
              fill="#172940"
              stroke="#89acc6"
              stroke-width="1"
            />
            <path d="M60-34 74-34 88-6 81 20 70 23 64-6Z" fill={hull} />
            <path d="M38-23 54-32 59-12 42-4Z" fill="currentColor" />
            <path d="M88 9 130 29 151 56 124 42 89 30Z" fill="#223556" />
            <path d="M97 18 124 32 133 43 103 29Z" fill="currentColor" />
            <path d="M143 18 164 27 187 76 168 67Z" fill="currentColor" />
            <path d="M144 19 161 28 174 55Z" fill="white" />
            <path d="M34 21 74-4 74 10 44 39Z" fill="#161c39" />
            <path d="M45 23 70 1M51 29 74 8M56 34 77 16" stroke="#68839a" stroke-width="3" />
            <path d="M75-16 84-12 68 30H61Z" fill="#a7c7df" />
            <path d="M66 23 79-35 74-8Z" fill="white" />
            <path d="M58-16 68-78 72-12Z" fill={hull} />
            <path d="M63-64H72L74-52H59Z" fill="currentColor" />
            <circle cx="157" cy="31" r="36" fill={light} opacity=".75" />
          </g>
          {#if fighter.id === 'flux'}
            <g
              transform="translate({asymmetric ? 27 : 0} {asymmetric ? 35 : 0}) rotate(18 118 -77)"
            >
              <rect
                x="101"
                y="-94"
                width="34"
                height="34"
                rx="6"
                stroke="currentColor"
                stroke-width="3"
                fill="#24112b"
              />
              <path
                d="M109-86l18 18m0-18-18 18"
                stroke="currentColor"
                stroke-width="5"
                stroke-linecap="round"
                stroke-dasharray="1 11.5"
              />
            </g>
          {/if}
        {/if}
      </g>
    {/each}
    {@render core(ghost ? 0.7 : 1)}
  {/if}
</svg>

<style>
  svg {
    display: block;
    height: 100%;
    width: 100%;
    overflow: visible;
  }
</style>
