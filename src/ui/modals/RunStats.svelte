<script lang="ts">
  import { uiState } from '../../core/UIState.svelte';
  import Icon from '../Icon.svelte';

  const pad = (value: number) => String(Math.floor(value)).padStart(2, '0');
</script>

<dl class="run-stats">
  <div>
    <dt><Icon name="timer" />Time</dt>
    <dd>{pad(uiState.gameTime / 60)}:{pad(uiState.gameTime % 60)}</dd>
  </div>
  <div>
    <dt><Icon name="growth" />Level</dt>
    <dd>{uiState.level}</dd>
  </div>
  <div>
    <dt><Icon name="skull" />Kills</dt>
    <dd>{uiState.kills}</dd>
  </div>
  <div>
    <dt><Icon name="bolt" />Best combo</dt>
    <dd>×{uiState.bestCombo}</dd>
  </div>
</dl>

<style>
  .run-stats {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    margin: 0;
    padding: 0.78rem 0;
    border-radius: 0.68rem;
    background: #080f21ad;
    border: 1px solid var(--color-border);
  }
  .run-stats > div {
    display: grid;
    justify-items: center;
    gap: 0.32rem;
  }
  .run-stats > div + div {
    border-left: 1px solid var(--color-border);
  }
  dt,
  dd {
    margin: 0;
  }
  dt {
    font: 700 0.76rem/1.15 var(--font-body);
    display: flex;
    align-items: center;
    gap: 0.33rem;
    color: #c6d5e9;
  }
  dt :global(svg) {
    font-size: 1.23em;
    color: #7edfff;
  }
  dd {
    font: 800 1.35rem/1.1 var(--font-mono);
    color: #f2f8ff;
  }
  @media (max-width: 540px), (max-height: 490px) {
    .run-stats {
      padding-block: 0.62rem;
    }
    dt {
      font-size: 0.71rem;
    }
    dd {
      font-size: 1.12rem;
    }
    dt :global(svg) {
      display: none;
    }
  }
  @media (max-width: 360px) {
    dt {
      font-size: 0.64rem;
    }
    dd {
      font-size: 0.96rem;
    }
  }
</style>
