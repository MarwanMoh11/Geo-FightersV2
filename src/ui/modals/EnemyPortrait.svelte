<script lang="ts">
  import type { EnemyType } from '../../core/enemyTypes';

  // The same silhouettes and lights as the arena meshes, shown at a
  // shallower angle so the faces and shield fronts stay recognizable.
  type Kind = EnemyType | 'boss';
  let { kind }: { kind: Kind } = $props();
  const portraits: Record<Kind, [string, string]> = {
    virus: ['#ff327a', 'Crimson sphere with pink-tipped spikes'],
    glitch: ['#2bff9b', 'Cluster of torn green shards'],
    firewall: ['#ff8325', 'Orange energy grid between two heavy pillars'],
    spitter: ['#ff46b2', 'Squat magenta shell with forward barbs'],
    stalker: ['#3effed', 'Teal dart with a luminous tip and rear fins'],
    enforcer: ['#35ffda', 'Armored sentry behind a cyan chevron shield'],
    colossus: ['#ffad32', 'Stacked metal drums with amber vents and side pods'],
    warden: ['#ff55df', 'Offset magenta prisms split by cyan light'],
    weaver: ['#89ffbd', 'Pale green core with orbiting crystals and a halo'],
    hydra: ['#ff3659', 'Three linked crimson heads with cyan eyes'],
    overseer: ['#dc67ff', 'Magenta eye surrounded by eight violet plates'],
    boss: ['#ff3350', 'A molten red core inside nested wireframe cages'],
  };
  const id = $props.id();
  const edge = `url(#${id}-edge)`;
  const glow = `url(#${id}-glow)`;
  const metal = `url(#${id}-metal)`;
  const color = $derived(portraits[kind][0]);
</script>

<svg viewBox="-64 -64 128 128" fill="none" role="img" aria-label={portraits[kind][1]} style:color>
  <defs>
    <linearGradient id="{id}-edge" x1=".18" y1="0" x2=".64" y2="1">
      <stop stop-color="white" />
      <stop offset=".32" stop-color="currentColor" />
      <stop offset="1" stop-color="currentColor" stop-opacity=".18" />
    </linearGradient>
    <linearGradient id="{id}-metal" x1=".14" y1="0" x2=".28" y2="1">
      <stop stop-color="#a2b8da" />
      <stop offset=".25" stop-color="#475e7c" />
      <stop offset=".66" stop-color="#243857" />
      <stop offset="1" stop-color="#0a1429" />
    </linearGradient>
    <radialGradient id="{id}-glow">
      <stop stop-color="white" />
      <stop offset=".18" stop-color="currentColor" />
      <stop offset=".55" stop-color="currentColor" stop-opacity=".36" />
      <stop offset="1" stop-color="currentColor" stop-opacity="0" />
    </radialGradient>
  </defs>

  {#snippet diamond(x: number, y: number, r: number)}
    <g transform="translate({x} {y}) scale({r})">
      <path d="M0-1.26 1 0 0 1.26-1 0Z" fill="currentColor" />
      <path d="M0-1.26 0 .23-1 0Z" fill="white" />
      <path d="M1 0 0 1.26 0 .23Z" fill="#270537" opacity=".55" />
    </g>
  {/snippet}

  <circle r="62" fill={glow} opacity=".36" />
  {#if kind === 'virus'}
    {#each [53, 47, 52, 49, 54, 45, 51, 47, 54, 48, 51, 45] as length, i}
      <g transform="rotate({i * 30 + 10})">
        <path d="M-6-25 -2-{length}H2L6-25Z" fill="#9e174e" stroke="#ff4277" />
        <circle cy={-length} r="10" fill={glow} />
        {@render diamond(0, -length, 5.3)}
      </g>
    {/each}
    <path
      d="M-33-13 -15-32 13-33 31-16 36 8 18 30-8 35-29 20Z"
      fill="#801032"
      stroke="#ff457e"
      stroke-width="2"
    />
    <path d="M-33-13 -15-32 13-33 23-6-2 22-25 8Z" fill="#e31d4e" />
    <path d="M-33-13 -15-32 13-33-6-20Z" fill="#ff7aa3" />
    <path d="M13-33 23-6 36 8 31-16Z" fill="#ad0d42" />
    <path d="M-29 20-2 22 18 30-8 35Z" fill="#4f0a34" />
    <circle r="28" fill={glow} />
    <circle r="8" fill="#ffb9d0" />
    <path
      d="M-24-8 -18-15 -13-9 -18-4Z M12 14 18 9 22 16 16 20Z M15-17l4-4 4 4-4 4Z"
      fill="#ff8dbb"
    />
  {:else if kind === 'glitch'}
    {#each [-30, 28, 69] as turn}
      <g transform="rotate({turn})">
        <path d="M-44-8 31-19 41-7-37 9Z" fill="#0b482f" stroke="#16e883" stroke-width="1.5" />
        <path d="M-44-8 31-19 35-13-39 1Z" fill={edge} />
        <path d="M-37 9 41-7 22 7-29 17Z" fill="#075d4a" />
      </g>
    {/each}
    <path d="M-60-17H-32L-39-13H-56ZM18 8H55L49 14H13ZM-49 26-6 17-12 24Z" fill="#14ff7c" />
    <path d="M-2-28 21-4 4 30-17 6Z" fill="#05dc8c" />
    <path d="M-2-28 21-4 0 3Z" fill="#cefff3" />
    <path d="M21-4 4 30 0 3Z" fill="#054935" />
    <circle r="27" fill={glow} />
    <path d="M-42 6-4 0 17-38 6-2 48-5 4 4-13 41-4 6Z" fill="white" />
    {@render diamond(-38, -36, 5)}
    {@render diamond(37, -31, 4)}
    {@render diamond(47, 23, 3)}
    {@render diamond(24, 43, 6)}
  {:else if kind === 'enforcer'}
    <path d="M-17-18V-41L-9-50H9L17-41V-18Z" fill={metal} stroke="#809bb6" stroke-width="2" />
    <path d="M-15-38H15V-24H-15Z" fill="#061327" />
    <path d="M-13-35H13L8-30H-8Z" fill="#97fff0" />
    {#each [-1, 1] as side}
      <g transform="scale({side} 1)">
        <path d="M17-17V-32H37L46-22V-12Z" fill={metal} stroke="#6f91ae" stroke-width="2" />
        <path d="M19-32H37L41-27H19Z" fill="#a4cbdb" />
      </g>
    {/each}
    <path d="M-50-22H50V34L40 46H-40L-50 34Z" fill="#061423" stroke="#176e7a" stroke-width="5" />
    <path
      d="M-46-19H46V33L38 42H-38L-46 33Z"
      fill="#0b3944"
      stroke="currentColor"
      stroke-width="3"
    />
    <path d="M-41-14H0V37H-36L-41 31Z" fill="#19505b" />
    <path d="M-39-12H39L-39 14Z" fill="#42b7ba" opacity=".28" />
    <path d="M-26-2 0 14 26-2V9L0 26-26 9Z" fill="currentColor" />
    <path d="M-26-2 0 14 26-2M-46 1V-19H-18M26 42H38L46 33V13" stroke="#edfffa" stroke-width="3" />
  {:else if kind === 'warden'}
    {#each [-1, 1] as side}
      {@render diamond(49 * side, -7 * side, 7)}
      {@render diamond(30 * side, 39 * side, 5)}
    {/each}
    {#each [-1, 1] as y}
      <path d="M-41 {y * 13}l40 -7 39 7-39 7Z" fill="#26faff" />
      <path d="M-18 {y * 13}h52" stroke="#eeffff" stroke-width="3" />
    {/each}
    {#each [[-5, -28], [8, 0], [-9, 28]] as [x, y]}
      <g transform="translate({x} {y})">
        <path d="M0-21 30 0 0 20-30 0Z" fill="#661052" stroke="#f057dc" stroke-width="1.6" />
        <path d="M0-21 30 0 0 3-30 0Z" fill={edge} />
        <path d="M0-21 0 3-30 0Z" fill="#ffadf4" />
        <path d="M0 3 30 0 0 20Z" fill="#ac1277" />
      </g>
    {/each}
    <path d="M7-7 16 0 7 9-2 0Z" fill="#5dffff" stroke="#f1ffff" stroke-width="2" />
  {:else if kind === 'firewall'}
    <path d="M-42-24H42V37H-42Z" fill="#481526" />
    <path d="M-37-15H37M-37 3H37M-37 21H37" stroke="#ff591d" stroke-width="4" />
    <path d="M-27-25V34M-9-25V34M9-25V34M27-25V34" stroke="#ff9b27" stroke-width="3.5" />
    <path d="M-49-33H49V-21H-49Z" fill="#843519" />
    <path d="M-53-32-43-41H43L53-32Z" fill="#ff8e35" />
    <path d="M-32-28H32" stroke="#ffcc5a" stroke-width="3" />
    {#each [-1, 1] as side}
      <g transform="scale({side} 1)">
        <path d="M36-32H53V35H36Z" fill="#59291f" stroke="#e76522" stroke-width="2" />
        <path d="M38-19H44V31H38Z" fill="#cb5621" />
        <path d="M33 33H54L58 39V45H32Z" fill="#6a2a13" stroke="#ee8a40" stroke-width="2" />
        <path d="M33 33H54L58 39H33Z" fill="#d55819" />
        <circle cx="44" cy="-27" r="14" fill={glow} />
        <circle cx="44" cy="-27" r="4.7" fill="#fff7bc" />
      </g>
    {/each}
    {#each [-28, 0, 28] as x}
      {@render diamond(x, -49, 4)}
    {/each}
  {:else if kind === 'spitter'}
    <path
      d="M0-50 20-27 38-12 35 17 19 28H-19L-35 17-38-12-20-27Z"
      fill="#750553"
      stroke="#d832a1"
      stroke-width="2"
    />
    <path d="M0-39 30-22 38-12 0 4-38-12-19-29Z" fill={edge} />
    <path d="M-38-12 0 4-25 17ZM38-12 0 4 25 17Z" fill="#d21b80" />
    {#each [-1, 1] as side}
      <g transform="scale({side} 1)">
        <path d="M17 7 34-3 49 38Z" fill="#591249" stroke="#ff46aa" stroke-width="2" />
        <path d="M17 7 28 4 49 38Z" fill="#fa68b6" />
      </g>
    {/each}
    <path d="M-14 15H14L0 54Z" fill="#8f145a" stroke="currentColor" stroke-width="2" />
    <path d="M-14 15H0V54Z" fill={edge} />
    <circle cy="-3" r="26" fill={glow} />
    <path d="M0-16 12-4 0 11-12-4Z" fill="#ffd1ee" />
    <path d="M0 22 5 35 0 56-5 35Z" fill="#ffabef" />
    <path d="M0 26V45" stroke="white" stroke-width="3" />
  {:else if kind === 'hydra'}
    <path d="M-39 9 -24-10H24L39 9" stroke="#5f1330" stroke-width="14" />
    <path d="M-39 9 -24-10H24L39 9" stroke="#46ffe4" stroke-width="3" />
    {#each [-2, -1, 0, 1, 2] as n}
      <g transform="translate({n * 15} {Math.abs(n) * 9 - 38}) rotate({n * 12})">
        <path d="M0-10 7 14H-7Z" fill="#87142c" stroke="#ff335d" stroke-width="2" />
        <path d="M0-10V14H-7Z" fill="#fc3858" />
      </g>
    {/each}
    {#each [[-39, 14, 0.78, -13], [39, 14, 0.78, 13], [0, -7, 1.08, 0]] as [x, y, s, turn]}
      <g transform="translate({x} {y}) rotate({turn}) scale({s})">
        <path
          d="M0-25 17-18 24-3 14 19 0 27-14 19-24-3-17-18Z"
          fill="#7f102b"
          stroke="#ff4166"
          stroke-width="2"
        />
        <path d="M0-25 17-18 24-3 0-9-24-3-17-18Z" fill={edge} />
        <path d="M-24-3 0-9 24-3 18 9H-18Z" fill="#230820" />
        <path
          d="M-17-1-4 2-8 7-15 5ZM17-1 4 2 8 7 15 5Z"
          fill="#5dfffb"
          stroke="#b1fffd"
          stroke-width="1.6"
        />
        <path d="M0-9 5 4 0 18-5 4Z" fill="#cc173a" />
        <path d="M-8 15H8" stroke="#ff5d79" stroke-width="3" />
      </g>
    {/each}
  {:else if kind === 'colossus'}
    <path d="M4-26V-46L11-51 19-47V-24Z" fill={metal} stroke="#7d5e3f" stroke-width="2" />
    {@render diamond(11, -50, 6)}
    {#each [[40, 23], [32, 4], [24, -15]] as [w, y]}
      <g transform="translate(0 {y})">
        <path
          d="M-{w}-6H{w}V12L{w * 0.54} 21H-{w * 0.54}L-{w} 12Z"
          fill="#402a28"
          stroke="#a36d38"
          stroke-width="2"
        />
        <path
          d="M-{w}-6 -{w * 0.54}-15H{w * 0.54}L{w}-6 {w * 0.54} 3H-{w * 0.54}Z"
          fill="#90603a"
        />
        <path d="M-{w}-6 -{w * 0.54}-15H{w * 0.54}L{w}-6" stroke="#ffc460" stroke-width="2" />
        <path d="M-{w}-6 -{w * 0.54} 3V21L-{w} 12Z" fill="#6b432b" />
        <path d="M{w}-6 {w * 0.54} 3V21L{w} 12Z" fill="#221923" />
        {#each [-1, 1] as side}
          <path d="M{w * 0.52 * side} 2V14" stroke="#ff8e12" stroke-width="6" />
          <path d="M{w * 0.52 * side} 3V13" stroke="#fff295" stroke-width="2" />
        {/each}
      </g>
    {/each}
    {#each [-1, 1] as side}
      <g transform="scale({side} 1)">
        <path d="M34 0H49L56 9V27L50 33H34Z" fill="#3c2a2a" stroke="#c78237" stroke-width="2" />
        <path d="M34 0H49L56 9H34Z" fill="#ffad41" />
        {@render diamond(45, 19, 5)}
      </g>
    {/each}
    <path d="M-10-20H10M-11 14H11M-15 32H15" stroke="#ffc434" stroke-width="3" />
  {:else if kind === 'stalker'}
    <g transform="rotate(-37)">
      <path d="M-17-54 -8-22 0-54 7-25 20-55 15-17H-13Z" fill={edge} opacity=".42" />
      <path d="M-24-29H24L18-17H-18Z" fill="#175367" stroke="#26cfb4" stroke-width="2" />
      <path d="M0-42 23-7 0 55-23-7Z" fill="#126466" stroke="#14d7bd" stroke-width="2" />
      <path d="M0-42 0 6-23-7Z" fill={edge} />
      <path d="M0 6 0 55-23-7Z" fill="#1cae9a" />
      <path d="M0 6 23-7 0 55Z" fill="#062842" />
      <path d="M0-30V48" stroke="#7dfff4" stroke-width="4" />
      <path
        d="M-27-14H-11L-13-6H-23ZM27-14H11L13-6H23Z"
        fill="#0f5662"
        stroke="#22c5b6"
        stroke-width="2"
      />
      {#each [-1, 1] as side}
        {@render diamond(22 * side, -27, 4)}
        {@render diamond(24 * side, -10, 4)}
      {/each}
      <circle cy="39" r="22" fill={glow} />
      <path d="M0 23 7 40 0 58-7 40Z" fill="#d7ffff" />
    </g>
  {:else if kind === 'weaver'}
    <ellipse
      rx="54"
      ry="35"
      stroke="#84ffd8"
      stroke-width="3"
      transform="rotate(-20)"
      opacity=".7"
    />
    <path
      d="M0-37 27-22 36 6 19 30-10 36-34 13-28-21Z"
      fill="#10634e"
      stroke="#70ffc6"
      stroke-width="2"
    />
    <path d="M0-37 27-22 16 0-28-21Z" fill={edge} />
    <path d="M-28-21 -15 17-34 13ZM27-22 36 6 19 30 16 0Z" fill="#40c88c" />
    <path d="M0-21 20-7 17 15 0 24-17 15-20-7Z" fill="#072f38" stroke="#9effce" stroke-width="2" />
    <circle r="25" fill={glow} />
    <circle r="10" fill="#edfff8" />
    <path d="M-54 0A54 35 0 0 0 54 0" transform="rotate(-20)" stroke="#c3ffe8" stroke-width="3" />
    {#each [-1, 1] as side}
      {@render diamond(0, side * 41, 8)}
      {@render diamond(50 * side, -18 * side, 8)}
      {@render diamond(33 * side, 20 * side, 4.5)}
    {/each}
  {:else if kind === 'overseer'}
    <circle r="49" stroke="#9623ed" stroke-width="3" />
    <circle r="37" fill="#130525" stroke="#5d2486" stroke-width="2" />
    {#each [0, 45, 90, 135, 180, 225, 270, 315] as angle}
      <g transform="rotate({angle})">
        <path d="M-16-51H16L12-33H-12Z" fill="#40125d" stroke="#c25cff" stroke-width="2" />
        <path d="M-16-51H16L10-44H-10Z" fill={edge} />
        <path d="M-12-33-16-51-10-44Z" fill="#853ed2" />
      </g>
    {/each}
    {#each [0, 90, 180, 270] as angle}
      <g transform="rotate({angle + 22.5})">
        {@render diamond(0, -49, 5)}
      </g>
    {/each}
    <path d="M-34 0Q0-45 34 0Q0 45-34 0Z" fill="#ff8ffa" stroke="#ed42ff" stroke-width="3" />
    <circle r="22" fill="#cd11f3" />
    <circle r="18" fill={glow} />
    <circle r="13" fill="#170424" />
    <circle cx="-7" cy="-8" r="5.5" fill="white" />
    <circle cx="8" cy="7" r="2.5" fill="#ff8aff" />
  {:else}
    <!-- System Corruption's three rotating cages surround black armor
         and an exposed molten core. -->
    <path
      d="M0-56 35-45 55-13 50 24 22 51-22 51-50 24-55-13-35-45Z"
      fill="#310725"
      stroke="#ff3caa"
      stroke-width="2"
    />
    <path
      d="M0-56 55-13 22 51-50 24-35-45 35-45 50 24-22 51-55-13Z M0-56-22 51 35-45 55-13-50 24"
      stroke="#ff41c1"
      stroke-width="1.6"
      opacity=".75"
    />
    <path d="M0-51 48 1 0 51-48 1Z M0-51V51 M-48 1H48" stroke="#ff822f" stroke-width="3" />
    {#each [0, 60, 120, 180, 240, 300] as angle}
      <g transform="rotate({angle + 15})">
        <path d="M-9-29 0-59 9-29 0-17Z" fill="#620e27" stroke="#ff2e58" stroke-width="1.5" />
        <path d="M0-59V-17L9-29Z" fill="#26091a" />
      </g>
    {/each}
    <path
      d="M-29-29H20L32-17V29H-20L-29 19Z M-29-29-16-16H32M-16-16V29 M20-29V18H-29 M20 18 32 29"
      stroke="#ff204e"
      stroke-width="2.5"
    />
    <circle r="29" fill="#fb142f" />
    <circle r="34" fill={glow} />
    {#each [0, 45, 90, 135, 180, 225, 270, 315] as angle}
      <g transform="rotate({angle + 16})">
        <path d="M-9-31H9L6-18H-6Z" fill="#140e1d" stroke="#ff7a4b" stroke-width="1.3" />
        <path d="M-9-31H9L5-27H-7Z" fill="#743043" />
      </g>
    {/each}
    <circle r="12" fill="#ff9046" />
    <circle r="7" fill="#fff6c1" />
  {/if}
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    height: auto;
    aspect-ratio: 1;
    background-color: #0a1326;
    background-image:
      linear-gradient(#8dafff0a 1px, transparent 1px),
      linear-gradient(90deg, #8dafff0a 1px, transparent 1px);
    background-size: 20% 20%;
    border-radius: 11px;
    box-shadow: inset 0 0 0 1px #758ec328;
  }
</style>
