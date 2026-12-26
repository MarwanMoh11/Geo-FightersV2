# GeoFighters 2.0 — Agent Guide

## Development

Use Node.js 22.15+ on the 22.x line or Node.js 24+. If the shell uses an older Node and nvm is available, select Node 22 before installing dependencies.

```sh
export NVM_DIR="$HOME/.nvm"
. "$NVM_DIR/nvm.sh"
nvm use 22
npm ci
```

- `npm run play` runs Vite and a private loopback party server together. To manage them separately use `npm run dev` (normally port 5173) and `npm run server` (port 3001).
- `npm run typecheck` runs `tsc --noEmit`. `npm run check` runs Svelte diagnostics. `npm run lint`, `npm run format:check` and `npm run format` cover client, server, shared code and tests.
- `npm test` runs the Node tests. `npm run verify` checks Svelte, lint, formatting and tests, then runs `npm run build` for TypeScript and Vite. Preview `dist/` with `npm run preview`.
- Install Chromium with `npx playwright install chromium`. `npm run test:browser` builds an isolated client and exercises a local four-player party. `npm run qa` also covers the extended browser suites, long playthroughs and balance simulations. Use `npm run test:balance -- --fighters=all` to include the full roster. See [CONTRIBUTING.md](CONTRIBUTING.md) for individual commands.
- After QA, `npm run release` creates web, server and combined self-host archives. `npm run test:release` exercises those archives locally. See the [release guide](docs/RELEASE.md) for the read-only `check:server` command, checksums and rollout order.

## Startup and run boundaries

`src/boot.ts` awaits `bootPortal()` before importing `src/main.ts`. Keep that order so portal saves are available before modules read the profile. Use `src/core/storage.ts` for best-effort local storage. The game must remain playable if the browser denies storage.

`startGame()` initializes one Three.js WebGL 2 renderer, mounts the Svelte UI and prepares the arena and fighter before enabling Play. `GameState.ts` drives menu, play, pause and result transitions. Reset run-specific state in `src/core/runReset.ts` so a rematch can reuse the page and party connection.

## Profiles and rewards

- `profileData.ts` defines which progress fields can move between devices. `profileBackup.ts` validates the entire file and keeps one restore point for **Previous save**. Transfers are available from the standalone main menu. Keep device settings, server overrides and room credentials out of backups.
- `leaderboard.ts` submits qualifying results once per run. **Anonymous** posts as `ANON` by default, **Callsign** uses the player's name and **Off** skips submission. Preserve this preference on the destination device when replacing a save.
- `DailyManager.ts` records the daily attempt at launch and restores the regular fighter and Corruption level on reset. `finishRun()` settles run credits and calls `onRunEnded()` to award each qualifying quest once per UTC day. Keep quest credits separate from the optional doubled run payout.
- `upgradeAssist.ts` ranks only the cards rolled by `UpgradeSystem`. **Owned** leaves new gear to the player. **All** can also choose new gear and healing. Use the same level spending path for automatic and manual choices.

## Entity-component system

`src/core/world.ts` stores plain entities. Flags include `isPlayer`, `isLocalPlayer`, `isEnemy`, `isProjectile`, `isParticle`, `isXP`, `isCredit` and `isOrbital`. Common fields include `position` and `velocity` vectors, `health` with current and maximum values, and an optional Three.js `transform`. Ordinary enemies use instancing and `rotationY` for facing. Players, the boss, chests and many projectiles have scene nodes.

- **Never reassign `entity.id` after `world.add()`.** The world mints a local ID, maps it to an array slot and uses swap removal. Reassigning it can corrupt another entity's slot. The identity check and linear fallback in `remove()` are defensive. Network IDs belong in the mirror maps in `src/core/net/arena.ts`.
- **Set indexed fields before adding the entity.** Only `world.add()` and `world.remove()` update the index sets. A field added later can be missing from every query that uses its index. Only add an entry to `indexKeys` when the field exists at creation.
- A component is present when its value is neither `undefined` nor `false`. Omit unused flags, especially `isLocalPlayer` on remote seats. Numeric zero still counts, including `lifeTimer: 0`.
- `world.with('isEnemy', 'position', 'health')` returns a cached iterable. Each call selects the smallest available index, or the whole entity array if none applies. Iteration rechecks requested fields. Use `.first` for one match. `world.count(key)` reads an index size and returns zero for unindexed keys.
- **Never call `world.with()` inside an inner loop.** Collect candidates once per frame in a reusable module-level array or grid. Snapshot a live query before a pass that can spawn or remove matching entities. A live set can visit enemies spawned during the same attack.

## Simulation and rendering

`src/main.ts` schedules frames with `requestAnimationFrame`. The normal arena frame follows this order, with authority checks at the relevant systems.

1. Read local input, smooth remote poses on the host, then run `AimSystem` and `PlayerControlSystem`. Local aim tracks the nearest enemy within 20 units, falling back to movement direction or forward. Weapon cooldowns drive automatic fire. Global weapons select targets separately.
2. Prepare combat state and party difficulty, update enemies, then process enemy abilities and timeline spawns. `EnemySystem` uses the pursuit map and `HordeGrid` for steering, targeting and separation.
3. Update weapons and orbitals, then run `PhysicsSystem` **before** `CollisionSystem`. Local movement uses bounded steps and `ArenaCollision` for walls. Shots retain their previous positions for swept hit tests. `CombatGrid` uses two-unit cells with reusable results. Consume a query's results before another query of the same kind.
4. Process lifetimes, debris, loot, passive effects, Overclock, pickups, map events, uplinks and breaches. The host or solo game also resolves chests, the finale and revives. Guests smooth mirrors and render cosmetic combat feedback.
5. Send network updates, batch arena shots, synchronize scene transforms, update the camera, wayfinding, damage numbers and UI, then draw the frame.

Keep movement ownership separate. Enemy steering and the finale move their actors before wall resolution. The physics system integrates local players and shots. Orbitals, loot and debris each have their own motion. Particle gravity and rebounds belong to `ParticleSystem`. A blanket Y clamp would break them.

`src/core/projectileVisuals.ts` groups arena shots into one instanced draw per active style across the party. Keep the original shot transforms for simulation and replication. `renderProjectiles()` gathers visible shots after movement, collision, expiry and smoothing, then disables their individual draw layers. Orbitals own their visibility. Hide arena batches during a dive.

`RenderSystem` batches the horde by enemy type, culls distant instances and drops blob shadows above 900 enemies except in Max mode. Keep shared type definitions in `enemyTypes.ts` independent of factories and Three.js. `enemyModels.ts` holds the reusable geometry and materials. Use `publishInstances` to upload only the live prefix of an instance buffer. A glow layer can share the body's matrix buffer when the transforms match.

`src/core/quality.ts` controls pixel ratio, particles and lighting. Low disables bloom and shadows. Medium and High use different bloom resolutions and disable shadow maps on mobile. Auto and Low support adaptive resolution. The renderer throttles shadow updates to 30 Hz. Arena markers use `WayfindingSystem` and `ArenaCues.svelte`. The dive has its own radar.

`arenaCollision.ts` supplies the wall geometry for movement, validation and smoothing. A guest can include recent turns in a movement update to disambiguate a bend around cover after a lost packet. `salvo.ts` defines the locked firing pattern for the Hydra and Overseer. Keep both `fireLanes.ts` and combat on that same definition so players see the actual attack.

Timed guest mirrors use `predictionLeft` for enemy shots, shockwaves and floor panels. A value of zero holds the entity for the next host snapshot. Only the snapshot sweep may remove it. Physics uses the remaining prediction time for movement, then `LifecycleSystem` spends that time once. On promotion, `adoptArena()` restores the confirmed pose and age and returns lifetime control to the simulation.

## Multiplayer and integration constraints

- `server.js` and `server/` handle rooms, signaling, relay traffic, checkpoints and scores. `src/core/net/party.ts` owns client membership and recovery. `shared/protocol.js` defines shared limits. Preserve stable seat IDs, run epochs and sequence checks through reconnects, host changes and rematches. The server reserves a numeric slot for each seat. `squad.ts` translates that slot into a public pilot number and color. Always route messages by connection ID.
- `src/core/network.ts` coordinates snapshots and reliable events. WebRTC carries frequent state updates between host and guests, with Socket.IO fallback per peer. Reliable decisions stay on Socket.IO. Keep snapshot encoding, fragment handling, player state and arena mirrors in their respective modules under `src/core/net/`.
- Each pilot drives their own movement. The host smooths reported guest poses before resolving hits. Guests predict nearby movement and reconcile against snapshots. The host owns spawns, combat outcomes, loot, revives and the party result. On promotion, resume from authoritative arena state and preserve network IDs.
- **Route personal rewards to the earner.** Use `awardCredits` for the player's wallet. Replicate personal state with the correct player row and send targeted effects such as a skeleton key or Magna-Pulse through `sendDirectEvent`. Writing a guest's reward directly to the host's `uiState` gives it to the wrong player.
- Solo menus and upgrade choices pause arena play. A solo dive owns the frame. In co-op, the host keeps simulating and sending updates through menus and dives. The diving pilot renders the dive locally.
- The host advances each pilot's 15-second menu shield in `pilotTimers.ts`. It drains during choices and pause menus and recovers half a second per second of play. Reopening a menu preserves the remaining charge. A downed pilot's own ping can enable `rescueDrift.ts` through the local input path. Manual movement cancels assistance. Keep weapons and loot disabled until the host confirms revival.
- A full snapshot's `build` can establish a delta baseline and complete a cold restore. A partial frame's `equipment` only refreshes a mirror. The temporary seat ticket can carry a last level pick through a reload. Reconcile it with the current host's validated gear and unspent levels before opening choices.
- In development and QA builds, `?debug` exposes `window.__coop` with the game loop's actual network, breach and gameplay modules. Drive tests through these instances. Importing a second URL for the same source can create separate Vite module state and a different socket. Production builds exclude these hooks.

## Model routing

- Delegate to **grunt** for bulk mechanical edits (renames, boilerplate, docstrings, find-and-replace).
- Delegate to **algo** for numeric/algorithmic work (complexity, data structures, geometry/physics math).
- Delegate to **visual** when an image/screenshot is in play (UI debugging, CSS/layout diffs).
- Delegate to **hard** only after a cheaper agent has genuinely failed on subtle logic/races/architecture.
- Hard rule: stay on the current model for long stretches. Switching models cold-starts the prompt cache and re-bills the entire context at full input rate. Delegate in bounded chunks (one cohesive task per hand-off), never per-turn.
