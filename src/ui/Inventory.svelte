<script lang="ts">
  import { uiState } from '../core/UIState.svelte';
  import { WEAPONS } from '../core/WeaponRegistry';
  import { PASSIVES } from '../core/PassiveRegistry';
  import { EVOLUTION_TIME_THRESHOLD } from '../core/EvolutionRegistry';
  import { formatBehaviourTag } from '../core/ExploitRegistry';
  import { getWeaponIcon, getPassiveIcon } from './icons';
  import Icon, { type IconName } from './Icon.svelte';

  let weapons = $derived(uiState.weaponSlots);
  let passives = $derived(uiState.passiveSlots);
  let held = $derived(new Set(passives.map((slot) => slot.passiveId)));
  let pastGate = $derived(uiState.gameTime >= EVOLUTION_TIME_THRESHOLD);
  const gate =
    Math.floor(EVOLUTION_TIME_THRESHOLD / 60) +
    ':' +
    String(EVOLUTION_TIME_THRESHOLD % 60).padStart(2, '0');
  const exploits: Record<string, IconName> = {
    ricochet_chip: 'reroll',
    overclock_module: 'bolt',
    chain_arc_adapter: 'link',
    caustic_pool: 'skull',
    overclock_crit: 'target',
    piercelane_driver: 'arrow',
    hardlight_shell: 'shield',
  };
  const tint = (color: number) => '#' + color.toString(16).padStart(6, '0');

  // Lookups are restricted to the same local SVG catalogue as upgrade cards.
  // Never render arbitrary markup from an inventory slot or a remote peer.
  function glyph(id: string, kind: 'weapon' | 'passive') {
    const art = kind === 'weapon' ? getWeaponIcon(id) : getPassiveIcon(id);
    return typeof art === 'string' && art.startsWith('<svg') ? art : '';
  }

  let loadout = $derived(
    weapons.map((slot) => {
      const def = WEAPONS[slot.weaponId];
      const partner = def?.evolutionRequires;
      const maxed = slot.level >= (def?.maxLevel ?? 8);
      const recipe =
        partner && def?.evolvesInto && !def.isEvolved
          ? {
              partner: PASSIVES[partner]?.name ?? partner,
              result: WEAPONS[def.evolvesInto]?.name ?? def.evolvesInto,
              state: !maxed
                ? 'building'
                : !held.has(partner)
                  ? 'need'
                  : pastGate
                    ? 'ready'
                    : 'wait',
            }
          : null;
      return {
        id: slot.weaponId,
        name: def?.name ?? slot.weaponId,
        level: slot.level,
        color: tint(def?.color ?? 0x76dbff),
        maxed,
        evolved: def?.isEvolved,
        recipe,
      };
    }),
  );

  // A held partner before the time gate means "wait", not "find it again".
  let next = $derived(
    loadout.find((s) => s.recipe?.state === 'ready') ??
      loadout.find((s) => s.recipe?.state === 'wait') ??
      loadout.find((s) => s.recipe?.state === 'need'),
  );
</script>

<div
  id="inventory-layer"
  class:hidden={uiState.gameState !== 'PLAYING'}
  class:with-event={uiState.combo >= 5 || uiState.bossHealth.active}
>
  {#if uiState.gameState === 'PLAYING' && (loadout.length || passives.length)}
    <div class="loadout" role="group" aria-label="Loadout">
      <div class="rack" role="group" aria-label="Weapons">
        {#if loadout.length === 1}
          <span class="weapon-name">{loadout[0].name}</span>
        {/if}
        {#each loadout as slot, i (slot.id)}
          {@const art = glyph(slot.id, 'weapon')}
          {@const readiness = Math.min(1, Math.max(0, uiState.weaponReadiness[i] ?? 1))}
          {@const note = slot.recipe
            ? slot.name + ' + ' + slot.recipe.partner + ' → ' + slot.recipe.result
            : slot.name}
          <div
            class="slot weapon"
            class:maxed={slot.maxed}
            class:evo-ready={slot.recipe?.state === 'ready'}
            role="img"
            aria-label={slot.name + ', level ' + slot.level}
            title={note}
            style:--tint={slot.color}
          >
            <div class="art" aria-hidden="true">
              {#if art}{@html art}{:else}<Icon name="target" />{/if}
            </div>
            <div class="cooldown"><div style:transform="scaleX({readiness})"></div></div>
            <span class="lvl"
              >{#if slot.evolved}<Icon name="star" />{:else}{slot.level}{/if}</span
            >
          </div>
        {/each}
      </div>

      {#if passives.length}
        <div class="rack" role="group" aria-label="Passives">
          {#each passives as slot (slot.passiveId)}
            {@const name = PASSIVES[slot.passiveId]?.name ?? slot.passiveId}
            {@const partner = weapons.some(
              (w) => WEAPONS[w.weaponId]?.evolutionRequires === slot.passiveId,
            )}
            {@const art = glyph(slot.passiveId, 'passive')}
            <div
              class="slot passive"
              class:partner
              title={name}
              role="img"
              aria-label={name + ', level ' + slot.level}
            >
              <div class="art" aria-hidden="true">
                {#if art}{@html art}{:else}<Icon name="chip" />{/if}
              </div>
              <span class="lvl">{slot.level}</span>
            </div>
          {/each}
        </div>
      {/if}

      {#if uiState.exploitsRevealed}
        <div class="rack exploits" role="group" aria-label="Exploits">
          <span class="rack-label">Exploits</span>
          {#each [0, 1, 2] as i}
            {@const def = uiState.exploitSlots[i]}
            {@const tag = def ? formatBehaviourTag(def) : ''}
            {@const text = def ? def.name + (tag ? ' · ' + tag : '') : 'Empty exploit slot'}
            <div
              class="slot exploit"
              class:empty={!def}
              class:epic={def?.rarity === 'epic'}
              title={text}
              role="img"
              aria-label={text}
            >
              {#if def}<span class="art"><Icon name={exploits[def.id] ?? 'chip'} /></span>{/if}
            </div>
          {/each}
        </div>
      {/if}
    </div>

    {#if next?.recipe}
      <div class="evo-hint" class:ready={next.recipe.state === 'ready'} role="status">
        <Icon name="tree" />
        <span
          ><span class="subject">{next.name}</span>{#if next.recipe.state === 'ready'}Open a chest
            to evolve{:else if next.recipe.state === 'wait'}Evolve after {gate}{:else}Find {next
              .recipe.partner}{/if}</span
        >
      </div>
    {/if}
  {/if}
</div>

<style>
  #inventory-layer {
    --slot: 2.62rem;
    --gap: 0.38rem;
    position: fixed;
    right: var(--hud-right);
    top: calc(var(--hud-top) + var(--hud-loadout) + var(--hud-gap));
    z-index: var(--z-inventory);
    pointer-events: none;
    width: min(var(--hud-wing), 18.5rem);
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    color: #eff8ff;
    font: 700 0.78rem/1.18 var(--font-body);
    gap: var(--gap);
  }
  .with-event {
    margin-top: var(--hud-event-space);
  }
  .loadout {
    max-width: 100%;
    display: flex;
    flex-direction: column;
    gap: var(--gap);
    align-items: end;
  }
  .rack {
    display: flex;
    justify-content: flex-end;
    gap: var(--gap);
    align-items: center;
    max-width: 100%;
  }
  .slot {
    --tint: #81c7ff;
    --ink: color-mix(in srgb, var(--tint) 73%, white);
    position: relative;
    display: grid;
    place-items: center;
    width: var(--slot);
    height: var(--slot);
    border: 1px solid color-mix(in srgb, var(--ink) 40%, #11192f);
    background: radial-gradient(
      ellipse 125% 115% at 25% 0%,
      color-mix(in srgb, var(--tint) 16%, #131e35),
      #080f22 92%
    );
    border-radius: 0.52rem;
    color: var(--ink);
    box-shadow: var(--hud-shadow);
  }
  .art {
    display: grid;
    place-items: center;
    font-size: calc(var(--slot) * 0.59);
    width: 1em;
    height: 1em;
    transform: translate(-7%, -8%);
  }
  .art :global(svg) {
    width: 100%;
    height: 100%;
    filter: none !important;
    stroke: currentColor;
  }
  .lvl {
    position: absolute;
    right: -2px;
    bottom: -2px;
    display: grid;
    place-items: center;
    width: 1.27em;
    height: 1.27em;
    background: #182a4d;
    color: white;
    font: 800 clamp(0.65rem, calc(var(--slot) * 0.31), 0.83rem)/1 var(--font-mono);
    border-radius: 0.25rem;
    box-shadow: 0 0 0 1px #050e1f;
  }
  .cooldown {
    position: absolute;
    left: 9%;
    bottom: 8%;
    width: 47%;
    height: 3px;
    overflow: hidden;
    background: #344663;
    border-radius: 2px;
  }
  .cooldown div {
    background: currentColor;
    height: 100%;
    transform-origin: left;
  }
  .maxed .lvl {
    color: #202139;
    background: #ffda70;
  }
  .evo-ready {
    border-color: #39f3b9;
    box-shadow: 0 0 8px #39f3b950;
  }
  .passive {
    --tint: #a5b9de;
    border-radius: 50%;
  }
  .passive.partner {
    --tint: #53efca;
  }
  .passive .art {
    transform: translate(-4%, -4%);
  }
  .exploit {
    --tint: #92acff;
    border-radius: 30%;
    height: calc(var(--slot) * 0.82);
    width: calc(var(--slot) * 0.82);
  }
  .exploit.epic {
    --tint: #fa85cf;
  }
  .exploit.empty {
    border: 1px dashed #6180a6;
    background: #07122bb0;
  }
  .exploit .art {
    transform: none;
  }
  .rack-label,
  .weapon-name,
  .evo-hint {
    font-size: 0.73rem;
    color: #d4e3ff;
    text-align: right;
    border: var(--hud-border);
    border-radius: 0.46rem;
    padding: 0.36rem 0.6rem;
    background: var(--hud-surface);
  }
  .weapon-name,
  .rack-label {
    font: 700 0.71rem/1.25 var(--font-mono);
    text-transform: uppercase;
    letter-spacing: 0.025em;
  }
  .evo-hint {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    color: #ffdf8e;
    line-height: 1.35;
    margin-top: 0.12rem;
  }
  .evo-hint :global(svg) {
    font-size: 1.25em;
  }
  .subject {
    display: block;
    color: #cad9f3;
    font-size: 0.94em;
  }
  .evo-hint.ready {
    color: #75f1c2;
  }
  @media (max-width: 1000px), (max-height: 595px) {
    #inventory-layer {
      --slot: 2.1rem;
      --gap: 0.27rem;
    }
    .rack-label,
    .weapon-name,
    .evo-hint {
      font-size: 0.68rem;
      padding: 0.28rem 0.42rem;
    }
    .subject {
      display: none;
    }
  }
  @media (max-width: 760px), (max-height: 465px) {
    #inventory-layer {
      --slot: min(1.8rem, calc((var(--hud-wing) - 20px) / 6));
      --gap: 0.22rem;
    }
    .slot:not(.passive, .exploit) {
      border-radius: 0.32rem;
    }
    .art {
      font-size: calc(var(--slot) * 0.65);
    }
    .cooldown {
      height: 2px;
    }
    .lvl {
      font-size: 0.58rem;
    }
    .rack-label,
    .weapon-name,
    .evo-hint {
      font-size: 0.63rem;
    }
  }
  @media (max-height: 465px) and (min-width: 541px) {
    #inventory-layer {
      --slot: 1.56rem;
    }
    .rack-label,
    .evo-hint {
      padding-block: 0.18rem;
    }
  }
</style>
