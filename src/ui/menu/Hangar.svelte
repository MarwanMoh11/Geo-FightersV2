<script lang="ts">
  import FighterArt from './FighterArt.svelte';
  import type { CharacterDef } from '../../core/CharacterRegistry';

  let { fighter }: { fighter: CharacterDef } = $props();
  let color = $derived(`#${fighter.color.toString(16).padStart(6, '0')}`);
  const id = $props.id();
</script>

<div class="stage" style:color aria-hidden="true">
  <svg class="platform" viewBox="-320 -165 640 330">
    <defs>
      <radialGradient id="{id}-burst">
        <stop stop-color="currentColor" stop-opacity=".7" />
        <stop offset=".35" stop-color="currentColor" stop-opacity=".28" />
        <stop offset="1" stop-color="currentColor" stop-opacity="0" />
      </radialGradient>
      <g id="{id}-shard">
        <path d="M0-36 18-14 0 36-18-14Z" fill="#452254" stroke="#fe539a" stroke-width="1.8" />
        <path d="M0-36 18-14-4-9Z" fill="#fb4a95" />
        <path d="M0-36-18-14-4-9Z" fill="#ae2567" />
        <path d="M-4-9 18-14 0 36Z" fill="#8e194d" />
        <path d="M0-36-4-9 0 36M-18-14-4-9 18-14" stroke="#ffc4d7" stroke-width="1.1" />
      </g>
    </defs>
    <ellipse rx="330" ry="210" cy="-13" fill="url(#{id}-burst)" opacity=".69" />
    <g transform="translate(0 116)">
      <ellipse
        rx="268"
        ry="46"
        cy="6"
        fill="#060a20"
        stroke="currentColor"
        stroke-opacity=".38"
        stroke-width="2"
      />
      <ellipse rx="271" ry="44" cy="1" fill="#111a38" stroke="#455682" stroke-width="4" />
      <ellipse
        rx="265"
        ry="44"
        cy="3"
        stroke="currentColor"
        stroke-width="3"
        stroke-dasharray="140 74 64 7 14 178 110 120"
      />
      <ellipse rx="248" ry="38" fill="#060d21" stroke="#060a1e" stroke-width="7" />
      <ellipse rx="238" ry="32" stroke="currentColor" stroke-opacity=".74" stroke-width="1.8" />
      <ellipse
        rx="221"
        ry="27"
        stroke="currentColor"
        stroke-opacity=".65"
        stroke-width="3"
        stroke-dasharray="1.5 8"
      />
      <ellipse rx="178" ry="25" fill="url(#{id}-burst)" />
      <ellipse rx="120" ry="15" fill="#050c24" fill-opacity=".8" />
      <path d="M-243-16h39m408 0h39M-222 17h44m356 0h44" stroke="currentColor" stroke-width="2" />
      <ellipse rx="185" ry="44" fill="url(#{id}-burst)" opacity=".65" />
    </g>
    <g class="shards">
      <use href="#{id}-shard" transform="translate(-244 -56) rotate(-22) scale(.79)" />
      <use href="#{id}-shard" transform="translate(-203 -95) rotate(14) scale(.34)" />
      <use href="#{id}-shard" transform="translate(239 -13) rotate(20) scale(.56)" />
      <use href="#{id}-shard" transform="translate(264 -54) rotate(16) scale(.28)" />
    </g>
    <g stroke="currentColor" stroke-width="3">
      <path
        d="M-213-13h6M183-47h4M-180 61h9M-185 12h2M199-85h11M119 85h5M-240 19h3M165-11h5"
        opacity=".76"
      />
      <path d="M-258 55h17M-249 47v17M149-91h13M155-97v13" stroke-width="1.4" />
    </g>
  </svg>
  <div class="craft">
    <FighterArt {fighter} />
  </div>
</div>

<style>
  .stage {
    position: relative;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .platform,
  .craft {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
  }
  .craft {
    inset: 0 14% 13%;
    width: 72%;
    height: 87%;
    transform: rotate(-9deg);
    animation: hover 4s ease-in-out infinite alternate;
  }
  @keyframes hover {
    0% {
      transform: translateY(-2%) rotate(-9deg);
    }
    100% {
      transform: translateY(2%) rotate(-7deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .craft {
      animation: none;
    }
  }
</style>
