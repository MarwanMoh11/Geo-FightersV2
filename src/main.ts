import { installSoloRecovery, tickSoloSave } from './core/soloRun';
import { renderProjectiles } from './core/projectileVisuals';
import { renderFields } from './systems/fieldArt';
import { ARENAS, getCurrentLevel, setCurrentLevel } from './core/LevelData';
import { isArenaUnlocked } from './core/ProgressManager';
import { bootProgress, renderingSuspended } from './core/startup';
import * as THREE from 'three';
import { initRenderer } from './core/renderer';
import { NetworkCadence } from './core/net/cadence';
import {
  setNetworkScene,
  enterPartyFromUrl,
  waitingForProtocols,
  netDebug,
  sendClientUpdate,
  sendHostUpdate,
  NetSmoothingSystem,
  HostPlayerSmoothingSystem,
} from './core/network';

import {
  spawnPlayer,
  spawnEnemy,
  initializePlayerForRun,
  applyCharacterModel,
} from './core/factories';
import { EnemyType } from './core/enemyTypes';
import {
  getCtx,
  resumeAudioContext,
  startMusic,
  muteForBackground,
  unmuteFromBackground,
} from './core/audio';
import { prepareCombatFrame } from './systems/CombatPlayers';
import { refreshPartyDifficulty } from './core/difficulty';
import { isPlaying, onStateChange, setGameState } from './core/GameState';
import { uiState, showToast } from './core/UIState.svelte.ts';
import { readLocal, storageAvailable } from './core/storage';
import { DEBUG, TEST_MODE, dlog } from './core/debug';
import { initPWA } from './core/pwa';
import { getFpsLimit } from './core/SettingsManager';
import { portalLoadingFinished, isPortalEmbed } from './core/portal';
import { updateDynamicResolution } from './core/quality';

// Register service worker + install-prompt brokering as early as possible —
// but never inside a portal iframe: the portal's CDN origin isn't ours, and a
// SW/install prompt there is at best dead weight, at worst a QA rejection.
// (Portal SDK boot itself already ran in boot.ts before this module loaded.)
if (!isPortalEmbed()) initPWA();

// Systems
import { GamepadSystem, initGamepad } from './systems/GamepadSystem';
import { InputSystem, controlsEnabled } from './systems/InputSystem';
import { PlayerControlSystem } from './systems/PlayerControlSystem';
import { PhysicsSystem } from './systems/PhysicsSystem';
import { RenderSystem, prewarmEnemyMeshes } from './systems/RenderSystem';
import { AimSystem } from './systems/AimSystem';
import { WeaponSystem } from './systems/WeaponSystem';
import { LifecycleSystem } from './systems/LifecycleSystem';
import { EnemySystem } from './systems/EnemySystem';
import { EnemyAbilitySystem } from './systems/EnemyAbilitySystem';
import { CollisionSystem } from './systems/CollisionSystem';
import { TimelineSpawnerSystem } from './systems/TimelineSpawner';
import { ParticleSystem } from './systems/ParticleSystem';
import { CameraSystem } from './systems/CameraSystem';
import { LootSystem, LootRenderSystem } from './systems/LootSystem';
import { ChestSystem, flushChest } from './systems/ChestSystem';
import { UISystem } from './systems/UISystem';
import { isGamePaused, flushDeferredLevelUps } from './systems/UpgradeSystem';
import { isGameOver, SoloDeathWatchdog } from './systems/GameManager';
import { FinaleBossSystem } from './systems/FinaleBoss';
import { PassiveEffectsSystem } from './systems/PassiveEffectsSystem';
import { OrbitalSystem } from './systems/OrbitalSystem';
import { OverloadSystem } from './systems/OverloadSystem';
import { AnomalySystem } from './systems/AnomalySystem';
import { updateFPS } from './systems/MainMenuSystem';
import { MusicDirector } from './systems/MusicDirector';
import { initLevel, updateGateFx } from './systems/LevelSystem';
import { WayfindingSystem } from './systems/WayfindingSystem';
import { DebugSystem } from './systems/DebugSystem';
import { benchmark } from './core/Benchmark';
import { initDamageNumbers, DamageNumberSystem } from './systems/DamageNumberSystem';
import { CoopSystem } from './systems/CoopSystem';
import { ShrineSystem } from './systems/ShrineSystem';
import { DestructibleSystem } from './systems/DestructibleSystem';
import { PickupSystem } from './systems/PickupSystem';
import { UplinkSystem } from './systems/UplinkSystem';
import { MapEventSystem } from './systems/MapEventSystem';
import { BreachSystem } from './systems/BreachSystem';
import { BreachDiveSystem } from './systems/BreachDiveSystem';
import { renderCombatEffects } from './systems/combatEffects';

// --- GAME-LOOP ERROR RESILIENCE ---
// The rAF loop reschedules itself at the top of animate(), so a thrown error
// doesn't kill the loop — but it DOES skip renderFrame() (last line of the
// body), which freezes the canvas while the reactive Svelte HUD keeps updating
// from network sync (reads as: world frozen, XP/HP/level still ticking).
// Wrapping the systems in try/catch lets renderFrame run and surfaces the
// throwing system via a throttled console error (avoid 60/s spam).
let _lastLoopErrorTs = 0;
let _lastLoopErrorMsg = '';
function logLoopError(e: unknown): void {
  const now = performance.now();
  const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  // Always log the first occurrence of a distinct error; thereafter throttle.
  if (msg !== _lastLoopErrorMsg || now - _lastLoopErrorTs > 1000) {
    _lastLoopErrorMsg = msg;
    _lastLoopErrorTs = now;
    console.error('[gameloop] system threw (frame skipped, render still runs)', e);
  }
}

// Resume in the gesture itself, including the first keyboard interaction.
// Retain the listeners for browsers interrupted by backgrounding or calls.
let audioReady = false;
let audioWarning = false;
function unlockAudio() {
  const context = getCtx(true);
  if (!context) {
    if (!audioWarning) showToast('Sound unavailable. Check browser audio permissions.');
    audioWarning = true;
    return;
  }
  if (context.state !== 'running') {
    void resumeAudioContext().then(() => {
      if (context.state === 'running') audioWarning = false;
      else if (!document.hidden && !audioWarning) {
        showToast('Sound paused. Tap or press a key to retry.');
        audioWarning = true;
      }
    });
  }
  if (!audioReady) {
    audioReady = true;
    startMusic();
  }
}
for (const type of ['pointerdown', 'keydown', 'touchend', 'click']) {
  document.addEventListener(type, unlockAudio, { capture: true, passive: true });
}

export async function startGame() {
  bootProgress('Preparing graphics', 55);
  if (readLocal('geo_arena') === 'data_core' && isArenaUnlocked('data_core'))
    uiState.arenaId = 'data_core';
  const { scene, camera, renderer, renderFrame } = await initRenderer();
  setNetworkScene(scene);

  // Debug hook: expose UI state + ECS world for the dev console / automated tests
  if (DEBUG) {
    (window as unknown as { uiState: typeof uiState }).uiState = uiState;
    (window as unknown as { world: typeof world }).world = world;
    // Renderer handle for profiling: renderer.info.render.calls is the only
    // honest draw-call count. Mesh counts in the scene graph approximate it but
    // miss batching, shadow passes and post-processing.
    (window as unknown as { __renderer: typeof renderer }).__renderer = renderer;
    // Swap the local player's model live (character rig inspection)
    (window as unknown as { applyCharacterModel: typeof applyCharacterModel }).applyCharacterModel =
      applyCharacterModel;
    const { initQa } = await import('./core/qa');
    initQa();
  }

  onStateChange((newState, oldState) => {
    if (newState === 'PLAYING' && oldState === 'MENU') {
      const arena = ARENAS[uiState.isDailyRun ? 'pit' : uiState.arenaId];
      if (getCurrentLevel() !== arena) {
        setCurrentLevel(arena);
        initLevel(scene);
      }
      // Decide before rolling protocols so the first solo draft can include
      // a forgiving choice. Daily runs still apply their seeded protocol.
      uiState.showOnboarding = !uiState.isMultiplayer && readLocal('geo_onboarded') !== '1';
      initializePlayerForRun(scene);
    }
  });

  installSoloRecovery(scene);
  bootProgress('Opening hangar', 75);
  const { mount } = await import('svelte');
  const App = (await import('./ui/App.svelte')).default;
  mount(App, { target: document.getElementById('app')! });
  initGamepad();

  document.getElementById('loading-screen')?.remove();
  if (!storageAvailable())
    showToast('Storage is unavailable. Progress will last for this tab only.');
  bootProgress('Building arena', 90);
  // Let the menu paint while the arena compiles. Play stays disabled until
  // both the level and fighter are available.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  initLevel(scene);
  spawnPlayer(scene);
  initDamageNumbers();

  prewarmEnemyMeshes(scene);
  renderFrame();
  uiState.engineReady = true;
  portalLoadingFinished();
  enterPartyFromUrl();
  startGameLoop(scene, camera, renderer, renderFrame);
}

// --- GAME LOOP (separated for clarity) ---
import { spawnChest } from './systems/ChestSystem';
import { world } from './core/world';

function startGameLoop(
  scene: THREE.Scene,
  camera: THREE.Camera,
  renderer: { render: (scene: THREE.Scene, camera: THREE.Camera) => void },
  renderFrame: () => void,
) {
  // DEBUG ONLY: Press 'C' to spawn a chest for testing (requires ?debug)
  if (DEBUG) {
    document.addEventListener('keydown', (e) => {
      if (e.key === 'c' || e.key === 'C') {
        const player = world.with('isPlayer', 'position').first;
        if (player) {
          const x = player.position.x + (Math.random() - 0.5) * 4;
          const z = player.position.z + (Math.random() - 0.5) * 4;
          const rarities: ('common' | 'uncommon' | 'rare' | 'epic')[] = [
            'common',
            'uncommon',
            'rare',
            'epic',
          ];
          const rarity = rarities[Math.floor(Math.random() * 4)];
          spawnChest(scene, x, z, rarity);
          dlog('[DEBUG] Spawned', rarity, 'chest at', x.toFixed(1), z.toFixed(1));
        }
      }
    });
  }

  if (TEST_MODE) {
    const TEST_ENEMY_KEYS: Record<string, EnemyType> = {
      '1': EnemyType.GLITCH,
      '2': EnemyType.VIRUS,
      '3': EnemyType.FIREWALL,
      '4': EnemyType.SPITTER,
      '5': EnemyType.STALKER,
      '6': EnemyType.ENFORCER,
      '7': EnemyType.COLOSSUS,
      '8': EnemyType.WARDEN,
      '9': EnemyType.WEAVER,
      '0': EnemyType.HYDRA,
      '-': EnemyType.OVERSEER,
    };
    document.addEventListener('keydown', (e) => {
      const type = TEST_ENEMY_KEYS[e.key];
      if (type) {
        const player = world.with('isPlayer', 'position').first;
        if (player) {
          const x = player.position.x + (Math.random() - 0.5) * 4;
          const z = player.position.z + (Math.random() - 0.5) * 4;
          spawnEnemy(scene, x, z, type as EnemyType);
          dlog('[TEST] Spawned', type, 'at', x.toFixed(1), z.toFixed(1));
        }
      }
    });
  }

  // Auto-pause when the tab/window loses focus (required by web game portals).
  // Multiplayer sessions are exempt: the host must keep simulating for the
  // other players, and clients would desync if they froze.
  const autoPause = () => {
    if (uiState.isMultiplayer) return;
    if (controlsEnabled() && !uiState.dive && !isGamePaused && !isGameOver) {
      setGameState('PAUSED');
    }
  };
  window.addEventListener('blur', autoPause);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      autoPause();
      muteForBackground(); // silence music/SFX in every state, incl. the menu
    } else {
      unmuteFromBackground();
    }
  });

  // --- GAME LOOP ---
  // dt is derived from the rAF timestamp (vsync-aligned), NOT from a
  // performance.now() sample taken inside the callback. The callback fires at a
  // jittery offset from vsync under load — sampling the wall clock there makes
  // the measured dt disagree with the interval the frame is actually shown for,
  // and since everything advances by `pos += vel * dt`, that noise turns into a
  // whole-view micro-stutter (worst on mobile / high-refresh panels, and worse
  // the more per-frame CPU work is on screen). The rAF timestamp is the frame's
  // scheduled present time, so successive deltas track the real display cadence.
  let prevFrameTime = 0; // ms, last rendered frame's rAF timestamp
  let smoothDt = 1 / 60; // low-passed dt fed to gameplay
  // Clamp dt so a backgrounded tab doesn't cause physics to tunnel on return
  const MAX_DT = 1 / 20;
  // Light delta smoothing: strips residual per-frame jitter while preserving the
  // average (so every dt-accumulating timer stays real-time). SNAP_DT is the gap
  // at which we treat the change as real (a genuine 60→30 drop / a hitch) and
  // jump instead of easing, so smoothing never lags an actual framerate change.
  const DT_SMOOTH = 0.15; // per-frame blend toward the raw delta (~100ms settle)
  const SNAP_DT = 0.008; // >8ms disagreement = real rate change, snap don't ease
  const cadence = new NetworkCadence();

  // --- FRAME LIMITER (battery) ---
  // rAF fires at display refresh (120-165Hz on modern screens) — pure battery
  // burn for a 60fps-class game. Frames outside the budget are skipped before
  // any work happens; the clock keeps accumulating so simulation stays
  // real-time. Menus/pause force a 30fps ceiling regardless of the setting.
  const MENU_FPS = 30;
  let nextFrameAt = 0;

  function animate(rafTime: number) {
    requestAnimationFrame(animate);
    if (renderingSuspended() || document.hidden) {
      prevFrameTime = nextFrameAt = 0;
      return;
    }

    const userCap = getFpsLimit(); // 0 = uncapped
    const inGame =
      uiState.gameState === 'PLAYING' || (uiState.isMultiplayer && uiState.gameState === 'PAUSED');
    const cap = inGame ? userCap : userCap > 0 ? Math.min(userCap, MENU_FPS) : MENU_FPS;
    if (cap > 0) {
      const now = rafTime;
      const budget = 1000 / cap;
      if (now + 0.6 < nextFrameAt) return; // skip: too early for the next frame
      // Drift-free schedule; resync after long stalls (tab switch etc.)
      nextFrameAt = nextFrameAt + budget > now ? nextFrameAt + budget : now + budget;
    }

    // Vsync-aligned delta from the rAF timestamp (spans skipped frames, since
    // prevFrameTime only advances on frames that actually run). Guard the first
    // frame and any missing timestamp with a 60fps fallback.
    const frameTime = rafTime || performance.now();
    const elapsed = prevFrameTime ? Math.max(0, (frameTime - prevFrameTime) / 1000) : 1 / 60;
    const rawDt = Math.min(elapsed, MAX_DT);
    prevFrameTime = frameTime;

    // Low-pass the delta to remove scheduling jitter; snap on real rate changes.
    smoothDt =
      Math.abs(rawDt - smoothDt) > SNAP_DT ? rawDt : smoothDt + (rawDt - smoothDt) * DT_SMOOTH;
    const dt = smoothDt;

    GamepadSystem(frameTime);

    // Update FPS counter
    updateFPS(performance.now());

    // Score the game (menus + win screens too) — picks the musical cue and
    // intensity from live state, so it runs before the shouldRunGame gate.
    MusicDirector(dt);

    // Adaptive resolution: feed the un-clamped frame time so sustained slowness
    // scales the render resolution down (and back up when there's headroom).
    // Skip while intentionally capped below its "slow" threshold (menu 30fps /
    // a user 30fps cap) or it would misread the cap as GPU overload.
    if (inGame && (userCap === 0 || userCap >= 60)) {
      updateDynamicResolution(elapsed);
    }

    const isMultiplayer = uiState.isMultiplayer;
    const inDive = !!uiState.dive;

    // --- BREACH DIVE (scene-transition spine, chunk2) ---
    // SOLO: the dive system owns the entire frame. It ticks the dive sub-scene
    // and renders it itself (bypassing renderFrame/bloom), and the arena is
    // legitimately frozen — there is nobody else in it. Placed BEFORE
    // shouldRunGame so the dive runs even if other modal flags (e.g.
    // showVictoryChoice) are set, and so we never render the arena while a
    // dive is showing.
    //
    // CO-OP: we must NOT return here. The arena has teammates in it, and if the
    // host returns early it stops simulating enemies AND stops broadcasting
    // snapshots — the entire party freezes for as long as one player is jacked
    // in. So in multiplayer the arena keeps running below (headlessly: no arena
    // render, no camera work) and the dive is ticked at the end of the frame,
    // where it takes the screen. See the render phase near the bottom.
    if (inDive && !isMultiplayer) {
      try {
        BreachDiveSystem(dt, scene, camera, renderer);
      } catch (e) {
        logLoopError(e);
      }
      return;
    }

    // Check if game should run (not in menu, not paused by upgrade modal, not game over)
    if (uiState.gameState === 'PLAYING' && !isGameOver) {
      flushChest(scene);
      flushDeferredLevelUps();
    }
    let shouldRunGame = false;
    if (isMultiplayer) {
      shouldRunGame =
        (uiState.gameState === 'PLAYING' || uiState.gameState === 'PAUSED') &&
        !isGameOver &&
        !uiState.networkRecovery;
    } else {
      shouldRunGame =
        isPlaying() &&
        !isGamePaused &&
        !isGameOver &&
        !uiState.showVictoryChoice &&
        !uiState.showChestCeremony &&
        !uiState.showProtocolChoice &&
        !uiState.showSecondChance &&
        // The first-run briefing and the How-to-Play reference both sit over a
        // live arena. Without these the horde spawned and the clock ran while
        // a brand-new player was still reading how to move — they finished the
        // tutorial already surrounded. (Co-op deliberately keeps simulating:
        // teammates are mid-run, and onboarding is skipped there anyway.)
        !uiState.showOnboarding &&
        !uiState.showHowTo &&
        // First rootkit ever: the reveal has to land, not scroll past while a
        // horde eats the player who just earned it.
        !uiState.exploitTutorial &&
        !uiState.dive;
    }

    if (!shouldRunGame) {
      // Still render something even when the arena sim is halted. A co-op dive
      // outliving the run (host died, game over) must keep painting the dive,
      // not snap back to a frozen arena behind the dive HUD.
      if (inDive) {
        try {
          BreachDiveSystem(dt, scene, camera, renderer);
        } catch (e) {
          logLoopError(e);
        }
      } else if (uiState.gameState !== 'MENU') {
        renderFrame();
      }
      return;
    }
    const isHost = uiState.isHost;

    // 1. Logic
    // Systems are wrapped: a single throwing system must not skip renderFrame
    // (see logLoopError). The UI/Camera/Render phase below stays outside the
    // try so the screen always advances even if a gameplay system errors.
    try {
      // NOTE: MusicDirector is NOT called here. It already ran unconditionally
      // near the top of the frame (it has to score menus and win screens too),
      // and calling it again inside the gate advanced its `lastPoll`
      // accumulator twice per frame while playing — the cue scheduler ran at
      // double rate for the entire run, and the work was paid twice.
      let _t: () => void;
      _t = benchmark.trace('InputSystem');
      InputSystem();
      _t();
      // Host: ease teammate bodies toward the positions those clients reported,
      // BEFORE collision resolves against them. They are never extrapolated.
      if (isMultiplayer && isHost) {
        _t = benchmark.trace('HostPlayerSmoothingSystem');
        HostPlayerSmoothingSystem(dt);
        _t();
      }
      _t = benchmark.trace('AimSystem');
      AimSystem();
      _t();
      _t = benchmark.trace('PlayerControlSystem');
      PlayerControlSystem(dt);
      _t();

      if (isMultiplayer && waitingForProtocols()) {
        PhysicsSystem(dt);
        if (!isHost) NetSmoothingSystem(dt);
      } else {
        if (!isMultiplayer || isHost) {
          prepareCombatFrame(dt);
          refreshPartyDifficulty();
        }
        _t = benchmark.trace('EnemySystem');
        EnemySystem(dt, scene);
        _t();

        if (!isMultiplayer || isHost) {
          _t = benchmark.trace('EnemyAbilitySystem');
          EnemyAbilitySystem(dt, scene);
          _t();
          _t = benchmark.trace('TimelineSpawnerSystem');
          TimelineSpawnerSystem(dt, scene);
          _t();
        }

        // 2. Combat
        _t = benchmark.trace('WeaponSystem');
        WeaponSystem(dt, scene);
        _t();

        _t = benchmark.trace('OrbitalSystem');
        OrbitalSystem(dt);
        _t();
        // 3. Physics/Visuals
        _t = benchmark.trace('PhysicsSystem');
        PhysicsSystem(dt);
        _t();
        if (isMultiplayer && !isHost) NetSmoothingSystem(dt);
        _t = benchmark.trace('CollisionSystem');
        CollisionSystem(scene, dt);
        _t();
        if (!isMultiplayer) SoloDeathWatchdog();

        renderFields(scene);
        _t = benchmark.trace('LifecycleSystem');
        LifecycleSystem(dt);
        _t();

        _t = benchmark.trace('ParticleSystem');
        ParticleSystem(dt, scene);
        _t();
        // Loot (XP/credit collection + leveling) is HOST-authoritative in co-op:
        // clients running it locally double-collected the synced XP mirrors and
        // triggered duplicate level-ups on top of the host's.
        if (!isMultiplayer || isHost) {
          _t = benchmark.trace('LootSystem');
          LootSystem(dt, scene);
          _t();
        }
        // ...but the instanced XP/credit gems are DRAWN for everyone, or the
        // joining player sees no orbs at all.
        _t = benchmark.trace('LootRenderSystem');
        LootRenderSystem(scene);
        _t();
        _t = benchmark.trace('PassiveEffectsSystem');
        PassiveEffectsSystem(dt);
        _t();
        _t = benchmark.trace('OverloadSystem');
        OverloadSystem(dt, scene);
        _t();
        _t = benchmark.trace('AnomalySystem');
        AnomalySystem(dt, scene);
        _t();
        _t = benchmark.trace('ShrineSystem');
        ShrineSystem(dt, scene);
        _t();
        _t = benchmark.trace('DestructibleSystem');
        DestructibleSystem(dt, scene);
        _t();
        _t = benchmark.trace('PickupSystem');
        PickupSystem(scene);
        _t();
        _t = benchmark.trace('MapEventSystem');
        MapEventSystem(dt, scene);
        UplinkSystem(dt, scene);
        _t();
        _t = benchmark.trace('BreachSystem');
        BreachSystem(dt, scene);
        _t();
        _t = benchmark.trace('updateGateFx');
        updateGateFx(dt);
        _t();

        if (!isMultiplayer || isHost) {
          _t = benchmark.trace('ChestSystem');
          ChestSystem(dt, scene);
          _t();
          _t = benchmark.trace('FinaleBossSystem');
          FinaleBossSystem(dt, scene);
          _t();
          _t = benchmark.trace('CoopSystem');
          CoopSystem(dt);
          _t();
        }
        renderCombatEffects(scene, dt);
      }

      if (isMultiplayer && !isGameOver) {
        const input = world.with('isLocalPlayer').first?.input;
        if (cadence.tick(dt, isHost, netDebug.lastSentBytes, input?.x ?? 0, input?.y ?? 0)) {
          if (isHost) sendHostUpdate();
          else sendClientUpdate();
        }
      }

      renderProjectiles(scene, dt, !inDive);

      // 4. UI & Camera
      // Skipped entirely while this client is jacked in (co-op only — solo
      // returned long before here). The arena above still SIMULATED, but it is
      // not on screen: the dive owns the camera and does its own render pass, and
      // RenderSystem would fight it for the local player's transform, which is
      // currently reparented into the dive scene.
      if (!inDive) {
        _t = benchmark.trace('RenderSystem');
        RenderSystem(dt, scene);
        _t();
        _t = benchmark.trace('CameraSystem');
        CameraSystem(dt, camera);
        WayfindingSystem(camera);
        _t();
        _t = benchmark.trace('DamageNumberSystem');
        DamageNumberSystem(dt, camera);
        _t();
      }
      _t = benchmark.trace('UISystem');
      UISystem();
      _t();
      if (!isMultiplayer) tickSoloSave();
    } catch (e) {
      logLoopError(e);
    }
    if (DEBUG) DebugSystem(scene); // Debug panel (Shift+Alt+D, requires ?debug)

    benchmark.endFrame();

    // Co-op dive: the arena simulated headlessly above; now hand the screen to
    // the dive, which renders itself.
    if (inDive) {
      try {
        BreachDiveSystem(dt, scene, camera, renderer);
      } catch (e) {
        logLoopError(e);
      }
    } else {
      renderFrame();
    }
  }

  requestAnimationFrame(animate); // first frame gets a real vsync timestamp too
}
