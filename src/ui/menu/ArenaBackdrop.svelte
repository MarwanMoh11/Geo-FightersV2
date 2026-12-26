<script lang="ts">
  // Static server towers and the perspective grid of the Pit, drawn once.
  const id = $props.id();
  const heights = [
    178, 113, 188, 331, 219, 84, 126, 54, 95, 121, 99, 78, 67, 112, 49, 81, 58, 85, 152, 107, 198,
    141, 80, 202, 238, 168, 88, 125, 153, 103, 67, 89, 158, 229, 190, 105, 164, 260, 184, 338, 199,
  ];
</script>

<div class="environment" aria-hidden="true">
  <svg viewBox="0 0 1600 900" preserveAspectRatio="none">
    <defs>
      <pattern id="{id}-dust" patternUnits="userSpaceOnUse" width="357" height="249">
        <path
          d="M13 54h2m73 157h1m123-106h1m25 88h2m63-182h1m-18 140h2M13 240h.6M52 12h1M154 44h2m142 166h1M110 105h1M330 90h1"
          stroke="#aacfff"
          stroke-width="1.6"
          opacity=".6"
        />
        <path d="M171 157h2m55-108h3M38 118h1M330 211h2" stroke="#5bdfff" stroke-width="2" />
      </pattern>
      <pattern id="{id}-servers" patternUnits="userSpaceOnUse" width="50" height="64">
        <path
          d="M3 4H33M3 9H33M3 14H33M3 19H33M3 24H33M3 29H33M3 34H33M3 39H33M3 44H33M3 49H33M3 54H33M3 59H33"
          stroke="#39508b"
          stroke-width="2.5"
          opacity=".5"
        />
        <path
          d="M4 14H15M4 24H23M4 34H12M21 39H28M10 54H31"
          stroke="#43acff"
          stroke-width="2"
          opacity=".65"
        />
      </pattern>
      <linearGradient id="{id}-skyline" x1="0" y1="0" x2="0" y2="1">
        <stop stop-color="#20285c" />
        <stop offset="1" stop-color="#080d24" />
      </linearGradient>
      <linearGradient id="{id}-floor" x1="0" x2="0" y1="0" y2="1">
        <stop stop-color="#0e1840" />
        <stop offset=".28" stop-color="#0b1330" />
        <stop offset="1" stop-color="#030715" />
      </linearGradient>
      <linearGradient id="{id}-grid" x1="0" y1="0" x2="1" y2="0">
        <stop stop-color="#7960f4" />
        <stop offset=".28" stop-color="#30c5f0" />
        <stop offset=".64" stop-color="#4856ab" />
        <stop offset="1" stop-color="#8e3cb7" />
      </linearGradient>
    </defs>
    <path d="M0 0H1600V614H0Z" fill="url(#{id}-dust)" opacity=".64" />
    <g opacity=".44">
      {#each heights as h, i}
        <g transform="translate({i * 40 - 4} {619 - h})">
          <rect width="38" height={h} fill="url(#{id}-skyline)" />
          <path d="M0 0h38m-38 0v{h}" stroke="#5696d8" opacity=".6" />
          <rect
            x="1"
            y="2"
            width="35"
            height={h - 2}
            fill="url(#{id}-servers)"
            opacity={0.4 + (i % 3) * 0.2}
          />
          {#if h > 150}
            <path d="M18 0V-18" stroke="#547aa2" stroke-width="2" />
            <path d="M18 -20v-3M2 2h12" stroke="#ff5c9a" stroke-width="3" />
          {/if}
        </g>
      {/each}
    </g>
    <path d="M0 614H1600V900H0Z" fill="url(#{id}-floor)" />
    <g stroke="url(#{id}-grid)" stroke-width="1.2" opacity=".36">
      <path
        d="M0 616H1600M0 620H1600M0 627H1600M0 639H1600M0 658H1600M0 688H1600M0 737H1600M0 811H1600"
      />
      <path
        d={Array.from(
          { length: 41 },
          (_, i) => `M${485 + (i - 16) * 48} 614L${485 + (i - 16) * 240} 900`,
        ).join('')}
      />
    </g>
    <path d="M545 614 74 900H12L540 614ZM355 615 0 689V694L355 615Z" fill="#1cf7ff" opacity=".09" />
    <path d="M622 614 1350 880M310 614 6 657" stroke="#fa3eac" stroke-width="3" opacity=".3" />
    <path d="M543 614 149 842M731 614 1571 729" stroke="#20e1ff" stroke-width="2" opacity=".31" />
  </svg>
</div>

<style>
  .environment {
    position: absolute;
    inset: 0;
    pointer-events: none;
    overflow: hidden;
    background:
      radial-gradient(ellipse 56% 30% at 30% 69%, #024e82a6, transparent),
      radial-gradient(ellipse 34% 44% at 3% 65%, #422081b8, transparent),
      radial-gradient(ellipse 51% 40% at 94% 61%, #39215db8, transparent),
      radial-gradient(ellipse 75% 80% at 32% 40%, #10204a, transparent), #050919;
  }
  svg,
  .environment::after {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  .environment::after {
    content: '';
    background:
      radial-gradient(ellipse 32% 8% at 29% 69%, #07d0ff3d, transparent),
      radial-gradient(ellipse 24% 10% at 0% 70%, #d92aff21, transparent),
      radial-gradient(ellipse 30% 12% at 100% 68%, #f5309b1c, transparent),
      radial-gradient(ellipse 43% 66% at 72% 48%, #04071ac9, transparent),
      radial-gradient(ellipse 75% 70% at 45% 45%, transparent 50%, #01041096);
  }
  @media (orientation: portrait), (max-width: 540px) {
    svg {
      width: 180%;
      height: 60%;
    }
    .environment {
      background:
        radial-gradient(ellipse 92% 30% at 51% 39%, #0a4c75, transparent),
        radial-gradient(ellipse 88% 48% at 5% 38%, #30175d, transparent),
        radial-gradient(ellipse 87% 40% at 96% 40%, #31175c, transparent), #050919;
    }
    .environment::after {
      background: linear-gradient(to bottom, transparent 38%, #050919 60%);
    }
  }
</style>
