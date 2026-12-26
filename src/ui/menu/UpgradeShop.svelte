<script lang="ts">
  import { uiState, saveLocal, showToast } from '../../core/UIState.svelte';
  import {
    SHOP_TRACKS,
    SHOP_CATEGORY_LABELS,
    getTrackCost,
    purchaseFee,
    totalRanksOwned,
    purgeSlots,
    type ShopCategory,
    type ShopTrack,
  } from '../../core/ShopRegistry';
  import { getBaseWeapons } from '../../core/WeaponRegistry';
  import { PASSIVES } from '../../core/PassiveRegistry';
  import { playMenuClick, playMenuBuy } from '../../core/audio';
  import { haptics } from '../../core/haptics';
  import Icon, { type IconName } from '../Icon.svelte';
  import Modal from '../Modal.svelte';

  let { onclose }: { onclose: () => void } = $props();
  const icons: Record<string, IconName> = {
    might: 'bolt',
    maxHealth: 'health',
    armor: 'shield',
    moveSpeed: 'speed',
    magnet: 'magnet',
    luck: 'luck',
    greed: 'coin',
    growth: 'growth',
    rerolls: 'reroll',
    banishes: 'banish',
    skips: 'skip',
    purge: 'purge',
  };
  const categories: ShopCategory[] = ['power', 'economy', 'agency'];
  const purgeCandidates = [...getBaseWeapons(), ...Object.values(PASSIVES)];
  let owned = $derived(totalRanksOwned(uiState.permanentUpgrades));
  let slots = $derived(purgeSlots(uiState.permanentUpgrades));
  let cheapest = $derived(
    Math.min(
      ...SHOP_TRACKS.map(
        (track) => getTrackCost(track, uiState.permanentUpgrades[track.id] || 0, owned) ?? Infinity,
      ),
    ),
  );

  function buy(track: ShopTrack) {
    const rank = uiState.permanentUpgrades[track.id] || 0;
    const cost = getTrackCost(track, rank, owned);
    if (cost === null || uiState.credits < cost) return;
    uiState.credits -= cost;
    uiState.permanentUpgrades[track.id] = rank + 1;
    saveLocal('geo_credits', JSON.stringify(uiState.credits));
    saveLocal('geo_permanent_upgrades', JSON.stringify(uiState.permanentUpgrades));
    playMenuBuy();
    haptics.reward();
    showToast(`${track.name} · Rank ${rank + 1}/${track.max}`);
  }

  function togglePurge(id: string) {
    const list = uiState.purgedUpgradeIds;
    const at = list.indexOf(id);
    if (at >= 0) list.splice(at, 1);
    else if (list.length < slots) list.push(id);
    else {
      showToast('Remove an item or upgrade Blacklist Daemon to add another.');
      return;
    }
    saveLocal('geo_purged_upgrades', JSON.stringify(list));
    playMenuClick();
  }
</script>

<Modal class="menu-sheet" title="Upgrades" size="lg" tone="gold" {onclose}>
  {#snippet readout()}
    <span class="ui-chip gold tnum" aria-live="polite"
      ><Icon name="coin" />{uiState.credits.toLocaleString('en-US')}<span class="sr-only"
        >credits</span
      ></span
    >
  {/snippet}

  <p class="note">
    {#if cheapest === Infinity}
      All permanent upgrades are at maximum rank.
    {:else}
      Upgrades apply to every run. Prices include a {purchaseFee(owned).toLocaleString(
        'en-US',
      )}-credit fee that rises with each purchase.
      {#if cheapest > uiState.credits}
        <strong
          >Earn {(cheapest - uiState.credits).toLocaleString('en-US')} more credits to afford the next
          upgrade.</strong
        >
      {/if}
    {/if}
  </p>
  {#each categories as category (category)}
    <h3>{SHOP_CATEGORY_LABELS[category]}</h3>
    <div class="shop-grid">
      {#each SHOP_TRACKS.filter((track) => track.category === category) as track (track.id)}
        {@const rank = uiState.permanentUpgrades[track.id] || 0}
        {@const cost = getTrackCost(track, rank, owned)}
        {@const affordable = cost !== null && cost <= uiState.credits}
        <div class="shop-card" class:affordable class:maxed={cost === null}>
          <span class="shop-icon"><Icon name={icons[track.id] ?? 'chip'} /></span>
          <div class="shop-text">
            <h4>{track.name}</h4>
            <p>{track.desc}</p>
            <div class="rank tnum">
              <span class="ui-pips" aria-hidden="true">
                {#each Array(track.max) as _, i (i)}
                  <span class="ui-pip" class:on={i < rank}></span>
                {/each}
              </span>
              {rank}/{track.max}
            </div>
          </div>
          <button
            class="ui-btn buy"
            disabled={!affordable}
            aria-label={cost === null
              ? `${track.name} maxed`
              : `Buy ${track.name} for ${cost} credits`}
            onclick={() => buy(track)}
          >
            {#if cost === null}
              Max
            {:else}
              <Icon name="coin" /><span class="tnum">{cost.toLocaleString('en-US')}</span>
            {/if}
          </button>
        </div>
      {/each}
    </div>
  {/each}

  {#if slots > 0}
    <h3>Blacklist · {uiState.purgedUpgradeIds.length}/{slots}</h3>
    <p class="note">
      Hide items from future offers. You can still level up weapons you already carry.
    </p>
    <div class="purge-grid">
      {#each purgeCandidates as item (item.id)}
        {@const blocked = uiState.purgedUpgradeIds.includes(item.id)}
        <button class="ui-btn" aria-pressed={blocked} onclick={() => togglePurge(item.id)}>
          {#if blocked}<Icon name="banish" />{/if}
          {item.name}
        </button>
      {/each}
    </div>
  {/if}
  {#snippet footer()}
    <button class="ui-btn primary" onclick={onclose}>Done</button>
  {/snippet}
</Modal>

<style>
  p {
    margin: 0.24rem 0 0;
    color: #b2c2dd;
    font-size: var(--fs-caption);
    line-height: 1.45;
  }
  .note {
    margin: 0;
    font-size: var(--fs-label);
  }
  .note strong {
    display: block;
    color: #ffda68;
    margin-top: 0.36rem;
  }
  h3 {
    font: 700 var(--fs-caption)/1.5 var(--font-mono);
    letter-spacing: 0.14em;
    color: #a6bad5;
    margin: 1rem 0 0.5rem;
    text-transform: uppercase;
  }
  .shop-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr));
    gap: 0.5rem;
  }
  .shop-card {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    background: #141d32;
    border: 1px solid var(--color-border);
    border-radius: var(--r-md);
    padding: 0.85rem;
    container-type: inline-size;
  }
  .shop-icon {
    flex: none;
    display: grid;
    place-items: center;
    width: 2.2rem;
    height: 2.2rem;
    font-size: 1.35rem;
    border-radius: var(--r-sm);
    background: #24304c;
    color: #98caff;
  }
  .shop-text {
    flex: 1;
    min-width: 0;
  }
  h4 {
    margin: 0;
    font-size: var(--fs-label);
    line-height: 1.3;
  }
  .rank {
    display: flex;
    gap: 0.55rem;
    align-items: center;
    margin-top: 0.44rem;
    color: #b7c9e9;
    font-size: 0.68rem;
  }
  .affordable {
    background: linear-gradient(100deg, #2a251e, #141d32);
    border-color: #ffce444f;
  }
  .maxed .shop-icon,
  .maxed .buy {
    color: var(--color-accent);
  }
  .ui-btn.buy {
    padding: 0.6rem;
    gap: 0.3em;
    min-width: 4.1rem;
    flex: none;
    font-size: 0.78rem;
    border-radius: var(--r-sm);
    font-weight: 700;
    color: var(--color-gold);
  }
  .ui-btn.buy:disabled {
    color: #b1bcd6;
    opacity: 1;
  }
  .ui-btn.buy:not(:disabled) {
    background: var(--color-gold);
    color: #221b0b;
  }
  .ui-btn.buy:not(:disabled):hover {
    background: #ffeb9a;
  }
  .maxed .ui-btn.buy:disabled {
    color: var(--color-accent);
  }
  .purge-grid {
    display: flex;
    gap: 0.45rem;
    flex-wrap: wrap;
    margin-top: 0.75rem;
  }
  .purge-grid button {
    font-size: var(--fs-caption);
    padding: 0.5rem 0.75rem;
  }
  .purge-grid button[aria-pressed='true'] {
    color: #ff9eb9;
    border-color: #ff467760;
    background: #ff467721;
  }
  @container (max-width: 280px) {
    .shop-icon {
      display: none;
    }
    .rank {
      gap: 0.32rem;
    }
    .ui-pips {
      gap: 3px;
    }
  }
  @media (max-height: 560px) and (min-width: 541px) {
    .shop-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .shop-card {
      padding: 0.55rem;
      gap: 0.5rem;
    }
    h3 {
      margin-top: 0.6rem;
    }
  }
</style>
