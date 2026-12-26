<script module lang="ts">
  import { WEAPONS } from '../../core/WeaponRegistry';
  import { PASSIVES } from '../../core/PassiveRegistry';
  import { getWeaponIcon, getPassiveIcon } from '../icons';

  // Chest rewards carry a display name. Resolve only against our local art,
  // so a remote payload can never supply markup for a reward card.
  const artwork = new Map<string, string>();
  for (const item of Object.values(WEAPONS)) artwork.set(item.name, getWeaponIcon(item.id));
  for (const item of Object.values(PASSIVES)) artwork.set(item.name, getPassiveIcon(item.id));
</script>

<script lang="ts">
  import Icon from '../Icon.svelte';
  let { name }: { name: string } = $props();
  let art = $derived(artwork.get(name));
</script>

<span class="reward-mark" aria-hidden="true">
  {#if art?.startsWith('<svg')}
    {@html art}
  {:else}
    <Icon name={name === 'HEALTH RECHARGE' ? 'health' : name === 'CREDITS' ? 'coin' : 'chip'} />
  {/if}
</span>

<style>
  .reward-mark {
    display: grid;
    place-items: center;
    background: linear-gradient(145deg, color-mix(in srgb, var(--tint) 18%, #0c182b), #0b1327);
    border-radius: 24%;
    color: var(--tint);
    border: 1px solid color-mix(in srgb, var(--tint) 42%, #131e32);
    height: 1em;
    width: 1em;
    flex: none;
  }
  .reward-mark :global(svg) {
    width: 65%;
    height: 65%;
    stroke: currentColor;
    filter: none !important;
  }
</style>
