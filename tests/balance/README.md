# Offline balance simulation

Run this optional tool from the repository root with Node 22.15 or newer on the 22.x line and the project's development dependencies installed. It does not run during the normal test suite.

```sh
node --import tsx tests/balance/run.ts --seeds=1,2,3,4,5 --curves=legacy,live
node --import tsx tests/balance/run.ts --styles=orbit,adaptive --seconds=90 --hz=60 --json
node --import tsx tests/balance/run.ts --styles=adaptive --finale-level=24 --json
node --import tsx tests/balance/run.ts --arenas=pit,data_core --styles=adaptive --jobs=3
node --import tsx tests/balance/run.ts --fighters=nova --arenas=pit,data_core --seeds=1,2,3,4,5,6,7,8 --seconds=120 --jobs=1 --json
node --import tsx --test tests/balance/seed.test.ts
```

Each invocation takes a temporary copy of the current source and runs each combination in a separate process. The default is two concurrent processes. Use `--jobs=1` through `--jobs=4` to adjust it. The harness uses a fresh Cypher profile with no purchases or corruption, the desktop camera at 1440 × 900, a fixed simulation step and a seeded random stream. Sound and leaderboard calls are disabled. No browser, server, network or player save is required.

Pass `--fighters=all` or a comma-separated list such as `--fighters=nova,rail` to use the selected characters' real starting stats and weapons. The worker checks each starter against the registry. It seeds gameplay just before the run initializer rolls the three protocol cards. Three.js object IDs and hit particles share a separate stream. The pilot has its own. This keeps cosmetic changes from shifting future offers, spawns and critical hits. Combat still consumes randomness as it unfolds, so two builds can diverge after their first different encounter. Repeat a baseline when comparing against reports made before the streams were separated.

The default arena is The Pit. Use `--arenas=pit,data_core` to repeat each run with Data Core's cover and lanes. The table distinguishes pilots that destroyed the boss from pilots that survived until it withdrew. JSON records both as a win and puts the method in `victory`.

Use `bossClosest` for the shortest horizontal distance to the boss. `bossStalledSeconds` counts one-second samples when the boss moved less than 0.1 units while more than four units from the pilot. This can also include changes of direction. `restoredHP` sums net health gains per frame, including pickups and recovery.

The profiles share production aim, movement, collision, loot, upgrades, waves, map events and boss logic. They skip rendering, menu time, manual breach dives and optional interactions. The opening protocol comes from the real three-card offer. The idle pilot accepts random upgrades and never activates Overload. The orbit pilot follows the keyboard soak test's right, down, left and up pattern, switching every three seconds. The adaptive pilot reconsiders eight directions every 200–350 ms, weighing nearby threats and loot. Both moving pilots use Overload when ready, prefer offensive upgrades and occasionally pick a random offer.

Only the adaptive pilot reacts to visible arena hazards. It looks 3.5 units ahead and penalizes directions into a red Leak square, a pending Data Core strike or the tracks during a maglev warning and crossing. It can still take damage when boxed in or caught between decisions. Idle and orbit ignore warnings and remain useful baselines. Rerun older adaptive comparisons with the current pilot because even one change of direction can alter later drops and upgrade offers.

The default `live` curve uses the current game. The `legacy` comparison changes only the level cost to 100 XP initially and 20% more per level, rounded down each time. Runs with `--finale-level=N` start at the boss encounter with a fresh arena and a build drafted from regular level-up offers. Treat them as separate stress tests. They lack the prior waves' surviving enemies, chest rolls and earned resources.

Use `--json` for one complete record per run in argument order. Times count simulated seconds from the start of the scenario. A `limit` result means the requested time expired before a win or death. A null `bossDamage` means the boss never spawned. The `checkpoints` list records health, level, kills, enemies, active shards and banked XP at selected times. `maxBurst` counts the largest number of levels earned in one frame. `longestXpGap` tracks seconds since the last pickup after the first one. `lostHP` sums net health loss per frame. Keep the frame rate fixed for paired comparisons. Small samples and scripted decisions are useful for spotting pacing problems and cannot estimate a human win rate.
