import './style.css';
import { bootPortal } from './core/portal';
import { bootComplete, bootFailed, bootProgress } from './core/startup';

// Hydrate a portal profile before importing modules which read saved progress.
async function boot() {
  bootProgress('Checking profile', 12);
  if (await bootPortal()) {
    bootProgress('Loading game', 32);
    const { startGame } = await import('./main');
    await startGame();
  }
  bootComplete();
}
void boot().catch(bootFailed);
