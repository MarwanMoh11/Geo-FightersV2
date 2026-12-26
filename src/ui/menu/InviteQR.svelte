<script lang="ts">
  let { url, code }: { url: string; code: string } = $props();
  let imageFailed = $state(false);

  async function makeImage(link: string) {
    const { renderSVG } = await import('uqr');
    // Keep the white quiet zone intact. Crisp edges avoid grey seams
    // between adjacent modules at fractional viewport and display scales.
    const svg = renderSVG(link, { ecc: 'Q', border: 4, pixelSize: 1 });
    const sharp = svg.replace('<svg ', '<svg shape-rendering="crispEdges" ');
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sharp);
  }
</script>

{#snippet unavailable()}
  <p role="alert">QR code unavailable. Copy the invite or share room {code}.</p>
{/snippet}

<div class="invite-qr">
  {#await makeImage(url)}
    <p role="status">Preparing QR code…</p>
  {:then src}
    {#if imageFailed}
      {@render unavailable()}
    {:else}
      <img {src} alt="Scan to join room {code}" onerror={() => (imageFailed = true)} />
    {/if}
  {:catch}
    {@render unavailable()}
  {/await}
</div>

<style>
  .invite-qr {
    display: grid;
    place-items: center;
    width: min(100%, clamp(190px, 44dvh, 286px));
    aspect-ratio: 1;
    margin-inline: auto;
    outline: 1px solid #93e7ff70;
    box-shadow: 0 0 25px #48d8ff16;
  }
  img {
    display: block;
    width: 100%;
    height: 100%;
    forced-color-adjust: none;
  }
  p {
    padding: 1rem;
    line-height: 1.45;
    text-align: center;
    color: #cbddf5;
  }
  @media (max-height: 560px) and (min-width: 541px) {
    .invite-qr {
      width: min(100%, calc(100dvh - var(--safe-top) - var(--safe-bottom) - 3rem), 286px);
    }
  }
</style>
