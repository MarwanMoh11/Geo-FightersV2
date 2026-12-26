<svg viewBox="-120 -120 240 240" fill="none" aria-hidden="true" focusable="false">
  <!-- The core comes apart along the same seams that held its armor. -->
  <g class="cage" stroke-linejoin="round">
    <path
      d="M0-93 55-75 89-29 89 29 55 75 0 93-55 75-89 29-89-29-55-75Z"
      fill="#300d29"
      fill-opacity=".72"
      stroke="#ff367b"
      stroke-width="2.5"
      stroke-dasharray="47 11"
    />
    <path
      d="M0-93 89-29 55 75-55 75-89-29Z M0 93-89 29-55-75H55L89 29Z"
      stroke="#f72f98"
      stroke-width="2"
    />
    <path d="M0-84 83 0 0 84-83 0Z" stroke="#ff8136" stroke-width="3" />
    <path
      d="M-53-54H31L53-33V54H-31L-53 33ZM-53-54-31-33H53M-31-33V54M31-54V33H-53M31 33 53 54"
      stroke="#ff214c"
      stroke-width="3"
    />
  </g>
  {#each [15, 75, 135, 195, 255, 315] as turn}
    <g transform="rotate({turn})">
      <g class="spike">
        <path d="M-14-53 0-104 14-53 0-33Z" fill="#270b22" stroke="#ff384e" stroke-width="2" />
        <path d="M0-104 0-33-14-53Z" fill="#971937" />
      </g>
    </g>
  {/each}
  {#each [12, 57, 102, 147, 192, 237, 282, 327] as turn, i}
    <g transform="rotate({turn})">
      <g class="plate" style:--twist={i % 2 ? '44deg' : '-32deg'}>
        <path d="M-21-50H21L0 1Z" fill={i % 2 ? '#ff3e26' : '#ff6b27'} />
        <path d="M-21-50 10-24 0 1Z" fill="#ffac48" />
        <path d="M-10-24H10L0 1Z" fill="#fff5af" />
        <path d="M-14-54H14L9-32H-9Z" fill="#231124" stroke="#ff995c" stroke-width="2" />
        <path d="M-14-54H14L8-48H-9Z" fill="#a54144" />
      </g>
      <path class="ember" d="M-4-75 2-89 4-78 0-69Z M10-69l4-6-1 9Z" fill="#ffad52" />
    </g>
  {/each}

  <!-- The broken orbit resolves around a winged crystal. -->
  <g class="crest">
    <g class="orbit">
      {#each [0, 180] as turn}
        <g transform="rotate({turn})">
          <path d="M-75-40A85 85 0 0 1 75-40" stroke="#48efde" stroke-width="2" opacity=".6" />
          <path
            d="M-76-54A93 93 0 0 1-32-87"
            stroke="#80ffdf"
            stroke-width="4"
            stroke-dasharray="39 7 6 7"
          />
          <path d="M33-87A93 93 0 0 1 68-63" stroke="#4bc8ff" stroke-width="2" />
          <path d="M0-104 6-96 0-88-6-96Z" fill="#bdfff5" />
        </g>
      {/each}
    </g>
    {#each [-1, 1] as side}
      <g transform="scale({side} 1)">
        <path
          d="M30-19 111-51 84-10 32 6Z M27 14 85-3 68 19 17 39Z M14 47 59 29 39 53 0 76Z"
          fill="#0876bd"
          stroke="#071933"
          stroke-width="5"
          stroke-linejoin="round"
        />
        <path d="M30-19 111-51 84-15 32 2Z" fill="#1cdddf" />
        <path d="M30-19 111-51 66-21 32-9Z" fill="#abffef" />
        <path d="M111-51 84-15 66-21Z" fill="#fff" />
        <path d="M27 14 85-3 68 14 19 33Z M14 47 59 29 39 48 0 70Z" fill="#2bbdef" />
        <path d="M27 14 85-3 58 12 23 23Z M14 47 59 29 34 45 8 57Z" fill="#74ffdb" />
      </g>
    {/each}
    <path d="M0-76 46-22 0 80-46-22Z" fill="#081e38" stroke="#08162d" stroke-width="7" />
    <path d="M0-76 46-22 0 80-46-22Z" fill="#14a8dc" stroke="#7dffe4" stroke-width="2" />
    <path d="M0-76 46-22 0-12-46-22Z" fill="#63ffd5" />
    <path d="M0-76V-12L-46-22Z" fill="#edffff" />
    <path d="M-46-22 0 80V-12Z" fill="#16e3bf" />
    <path d="M0-57 33-20 0 39-33-20Z" fill="#071b35" />
    <path d="M0-49 7-23 26-17 7-10 0 20-7-10-26-17-7-23Z" fill="#eaffff" />
    <path d="M0 20 7-10 26-17 0-14-7-23Z" fill="#76ffdc" />
    <path d="M-14 27 0 48 14 27 0 64Z" fill="#c8fff9" />
  </g>
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    height: 100%;
    background: radial-gradient(circle, #28ffd33d, #03c9ff14 41%, transparent 69%);
  }
  .cage,
  .crest,
  .orbit {
    transform-box: fill-box;
    transform-origin: center;
  }
  .cage {
    animation: fracture 380ms ease-in both;
  }
  .spike,
  .plate,
  .ember {
    transform-box: fill-box;
    transform-origin: center;
    animation: scatter 530ms 85ms cubic-bezier(0.18, 0.66, 0.29, 1) both;
  }
  .spike {
    --travel: -40px;
    --twist: 19deg;
    animation-delay: 40ms;
  }
  .ember {
    --travel: -35px;
    --twist: 95deg;
    animation-duration: 1.5s;
  }
  .crest {
    animation: reveal 470ms 130ms both;
  }
  .orbit {
    animation: drift 1.72s 150ms ease-out both;
  }
  @keyframes fracture {
    28% {
      transform: scale(0.92) rotate(5deg);
      opacity: 1;
    }
    to {
      transform: scale(1.19) rotate(19deg);
      opacity: 0;
    }
  }
  @keyframes scatter {
    0% {
      transform: translateY(0) rotate(0) scale(1);
      opacity: 1;
    }
    52% {
      opacity: 0.88;
    }
    to {
      transform: translateY(var(--travel, -80px)) rotate(var(--twist)) scale(0.26);
      opacity: 0;
    }
  }
  @keyframes reveal {
    from {
      transform: scale(0.17);
      opacity: 0;
    }
    62% {
      transform: scale(1.045);
      opacity: 1;
    }
    to {
      transform: scale(1);
      opacity: 1;
    }
  }
  @keyframes drift {
    from {
      transform: rotate(-36deg);
    }
    to {
      transform: rotate(0deg);
    }
  }
</style>
