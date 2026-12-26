<script lang="ts">
  import { uiState, saveLocal } from '../core/UIState.svelte';
  import { readLocal } from '../core/storage';
  import { controlsEnabled } from '../systems/InputSystem';
  import { WEAPONS } from '../core/WeaponRegistry';
  import Icon from './Icon.svelte';

  const touch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const tips = {
    overclock: {
      icon: 'bolt',
      text: touch ? 'Tap the lightning bolt to use Overclock.' : 'Press Space to use Overclock.',
    },
    boss: { icon: 'warn', text: 'Circle the boss and dodge its shots.' },
    evolve: {
      icon: 'tree',
      text: 'Pair a maxed weapon with its passive. Open a chest after 5:00.',
    },
    exploit_stack: { icon: 'chip', text: 'Your exploits work together. You can equip three.' },
    combo: { icon: 'target', text: 'Chain kills within two seconds. A hit breaks the combo.' },
  } as const;
  type Tip = keyof typeof tips;

  const seen = $state<Record<string, boolean>>({});
  for (const id of Object.keys(tips)) seen[id] = readLocal('geo_tip_' + id) === '1';
  let cooldown = $state(false);
  let rest: ReturnType<typeof setTimeout> | undefined;
  $effect(() => () => clearTimeout(rest));

  // Re-evaluate live conditions instead of retaining a queue across runs.
  // Interrupted lessons can return if still relevant. Squad cues, node
  // prompts and timed objectives always have the screen to themselves.
  const current = $derived.by((): Tip | null => {
    if (
      !controlsEnabled() ||
      uiState.isMultiplayer ||
      uiState.dive ||
      uiState.gameTime < 3 ||
      uiState.health.current <= 0 ||
      uiState.breachPrompt ||
      uiState.uplink ||
      uiState.hazardWarning ||
      uiState.toast ||
      cooldown
    )
      return null;
    if (!seen.overclock && uiState.overloadCharge >= 100 && !uiState.overloadActive)
      return 'overclock';
    if (uiState.bossHealth.active) return seen.boss ? null : 'boss';
    if (
      !seen.evolve &&
      uiState.weaponSlots.some((w) => {
        const def = WEAPONS[w.weaponId];
        return def?.evolvesInto && !def.isEvolved && w.level >= def.maxLevel;
      })
    )
      return 'evolve';
    if (!seen.exploit_stack && uiState.exploitSlots.filter(Boolean).length >= 2)
      return 'exploit_stack';
    if (!seen.combo && uiState.combo >= 25) return 'combo';
    return null;
  });

  $effect(() => {
    const id = current;
    if (!id) return;
    const timer = setTimeout(() => {
      seen[id] = true;
      saveLocal('geo_tip_' + id, '1');
      cooldown = true;
      rest = setTimeout(() => (cooldown = false), 2500);
    }, 4600);
    return () => clearTimeout(timer);
  });
</script>

{#if current}
  <div class="coach-card" role="status">
    <Icon name={tips[current].icon} />
    <span
      >{current === 'overclock' && uiState.usingGamepad
        ? 'Press A to use Overclock.'
        : tips[current].text}</span
    >
  </div>
{/if}

<style>
  .coach-card {
    position: fixed;
    bottom: calc(var(--safe-bottom) + clamp(16px, 4vh, 42px));
    left: var(--safe-left);
    right: var(--safe-right);
    margin-inline: auto;
    width: fit-content;
    max-width: min(360px, calc(100% - var(--safe-left) - var(--safe-right) - 24px));
    z-index: var(--z-prompt);
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 10px 14px;
    border: 1px solid #32597b;
    border-radius: 11px;
    color: #ecf6ff;
    background: #071428ed;
    box-shadow: 0 4px 20px #0207164d;
    font: 650 14px/1.35 var(--font-body);
    pointer-events: none;
  }
  .coach-card :global(svg) {
    width: 18px;
    height: 18px;
    color: #70e3ff;
    flex: none;
  }
  @media (max-height: 520px), (max-width: 540px) {
    .coach-card {
      padding: 8px 10px;
      font-size: 12px;
      gap: 7px;
    }
  }
  @media (orientation: landscape) and (max-height: 520px) {
    .coach-card {
      max-width: min(330px, calc(100% - var(--safe-left) - var(--safe-right) - 182px));
    }
  }
</style>
