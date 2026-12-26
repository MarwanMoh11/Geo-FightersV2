# GeoFighters 2.0

GeoFighters is a browser survival shooter for one to four players. Steer through a swarm, build a loadout and take on System Corruption. Weapons aim and fire automatically. You decide where to move, when to use Overclock and whether to risk a dive for better gear.

**[Play in your browser](https://marwanmoh11.github.io/Geo-FightersV2/)** · [Release guide](docs/RELEASE.md) · [Test results](docs/QA.md) · [Press kit](docs/PRESS.md) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)

To play this checkout with a local party server, run `npm ci` followed by `npm run play`.

## Your first run

Choose **Play** for a solo run in **The Pit**. After the flight briefing, choose one of three protocols. On your first regular run, try **Vampiric Cache** to heal 2 HP per second at the cost of 20% of your maximum health. Move close to blue XP shards to level up and choose upgrades. Watch the tracks when they flash. A passing train can clear a path through the swarm.

- **Build a loadout.** Eight fighters have different starting weapons and abilities. There are 17 base weapons, 17 evolutions and 16 passive modules. Check **Evolutions** for recipes. Max a weapon, collect its matching passive, then open an elite chest at or after **5:00**.
- **Break a Data Vault.** The first gold padlock appears at **1:00**. Stay close enough for your weapons to target it and crack it in 18 seconds for a chest and credits.
- **Use the floor panels.** A cyan bolt doubles your fire rate. A purple cross heals you and speeds up everyone, including the swarm. Lure enemies onto red panels for extra credits and fire from safety.
- **Hack a data node.** At a door, choose **Jack in**. Complete the hack, then finish the dive before Trace reaches 100%. A lower Trace improves your reward. Try four hacks, six dive missions and seven vault exploits.
- **Dodge a volley.** Watch for the Hydra at **3:00** and the Overseer at **7:00**. Move between the marked lanes before they fire or put a pillar between you and the attacker. See **How to play → Enemies** for the full field guide.
- **Win a run.** System Corruption arrives at **8:00**. Destroy the boss or survive until **10:00**. In solo play you can extract or keep going in Endless.
- **Try another arena.** A victory unlocks **Data Core**. Select the arena name on the main menu to switch maps. In Data Core, lure enemies into the strike circles and get clear before impact.

Spend credits on permanent upgrades or raise Corruption for a harder run.

## Daily runs and quests

The **Daily run** gives you one attempt per UTC day in The Pit with a fixed fighter, protocol and Corruption level. Starting the run uses the attempt, even if you quit.

Check **Today's quests** in Records or the pause menu. Complete any of the three goals in a regular run, co-op or the daily challenge. Each goal tracks one run at a time. Finish the run to bank its reward. The results screen lists quest credits separately. Each quest pays once and resets at midnight UTC.

## Controls

| Action                                         | Keyboard                      | Touch                     | Controller          |
| ---------------------------------------------- | ----------------------------- | ------------------------- | ------------------- |
| Move                                           | `WASD` or arrow keys          | Drag on the arena         | Left stick or D-pad |
| Activate your fighter's charged Overclock      | `Space`                       | Tap the lightning button  | `A`                 |
| Pick a protocol or upgrade                     | `1`–`9` or arrows and `Enter` | Tap a card                | D-pad and `A`       |
| Start a breach at a door                       | `E`                           | **Jack in**               | `X`                 |
| Attempt a harder breach for bonus loot         | `Q`                           | **Overclock** at the door | `RB`                |
| Spend a skeleton key to skip the hack and dive | `F`                           | **Key**                   | `LB`                |
| Rally the squad or request a revive            | `G`                           | **Ping**                  | `Y`                 |
| Pause solo or open the co-op menu              | `P` or `Esc`                  | Pause button              | `Start`             |
| Leave a hack or dive and forfeit the reward    | `Esc`                         | **Eject**                 | `B`                 |

In menus, use the left stick or D-pad to navigate, `A` to confirm and `B` to go back. `LB` and `RB` cycle through actions and sliders. Text entry and enabling audio may require a keyboard or a tap.

**Settings → Controls → Auto-pick upgrades** defaults to **Off**. **Owned** levels equipment you already have when a matching card appears. You still pick new gear. **All** chooses from the cards offered, favoring evolution pairs and emergency heals.

You can also switch on **Auto-level owned gear** when choosing an upgrade. Finish that choice yourself. The setting applies from your next level and stays on until you change it.

Under **Settings → Display**, **Reduce flashes** cuts back on bloom, particles, friendly fire effects and hit flashes. Enemy shots and danger markers stay visible. Set **Reduce motion** separately.

## Play with friends

Choose **Play with friends** → **Host a lobby**. Select **QR** for a friend to scan, copy an invite, use your device's share sheet or read out the four-character code. Guests can open the link or paste it into the room code field. If you've set a custom server in **Advanced**, everyone needs to set the same one. Invites only carry the room code. QR is available on a shared web address, including [local Wi-Fi](#play-on-the-same-wi-fi).

Guests pick their fighters and select **Ready up**. The host selects **Start run**. The squad plays on the host's arena and Corruption level. On the current party server you can move and ping while everyone chooses a protocol. The first wave starts when everyone has chosen or after 20 seconds, whichever comes first.

Switching apps to share an invite keeps you in charge while the lobby stays connected. If someone disconnects before launch, wait for them to return or select **Free seat** beside their name and confirm. They can rejoin with the room code while a slot is open. Only the host can free an offline seat, and only before the run starts.

White brackets follow your ship. Match the numbers on teammate markers to the squad list, even if everyone picked the same ship or callsign. Your number stays with you through reconnects and host changes on a v2 server.

The arena keeps running while you choose upgrades, open the menu or dive. Your menu shield holds up to 15 seconds of protection and recharges as you play. Once it runs out, enemies can hit you in the menu. Defend a teammate's door while they hack or dive.

Collect a chest and keep steering. In co-op, the pilot who picks it up gets the rewards immediately. Each item appears at the bottom of that pilot's screen. Chests use no menu shield.

If you're down, drift toward a teammate. To call for help and follow an ally around cover, release the movement controls and press **G**, **Y** on a controller or **Ping** on touch. Steer to take over. Stay together for three seconds to revive at half health. Capturing the green uplink also revives downed squadmates.

If you lose your connection, keep the same tab open or reload it. The current server holds a disconnected seat for up to 90 seconds and can promote another pilot if the host drops. On the results screen, the host can choose **Return to lobby** for a rematch. Leaving deliberately gives up your seat.

## Scores and saves

In a regular solo run or Endless, choose **Pause → Save and quit** to keep one run in this browser. Choose **Resume run** on your next visit. Continuing in a different tab moves the run there. **Quit run** and **Replace run** discard the checkpoint and unbanked rewards.

With writable storage, the game also saves after 10 seconds, about every 20 seconds of play after that, and when you pause or leave the page. It waits for a safe moment outside choices, hacks and dives. Recovery returns to the last successful checkpoint. A few seconds of play and short-lived weapon effects can be lost. Daily challenges and co-op have separate rules and leave your solo slot alone.

See **Records → Stats** for the last ten results. Open a run to inspect its loadout, damage and what brought you down.

In **Settings → Profile**, **Score sharing** defaults to **Anonymous**. The game submits runs lasting at least 30 seconds to the public leaderboard as `ANON`. Your squad still sees your callsign. Choose **Callsign** to attach it to future scores or **Off** to stop posting. Existing public entries stay on the board.

To transfer progress, open the standalone game, finish your run and leave the lobby. Under **Settings → Profile**, choose **Export save** and keep the JSON file private. On the destination device, choose **Import save**, review the preview and select **Replace save**. The game reloads with your callsign, credits, unlocks and records. Device settings and the solo checkpoint stay out of the export. **Importing clears the destination's solo checkpoint.** Use **Previous save** to undo the profile change.

Co-op and online scores need a connection. Supported browsers can cache the game for offline solo play after an online visit. If site storage is blocked, progress lasts only for the current tab. You can still export a backup, but importing requires writable storage.

## Run locally

Use a WebGL 2 browser and Node.js 22.15 or newer on the 22.x line, or Node.js 24+. From the repository root, run

```sh
npm ci
npm run play
```

Open [127.0.0.1:5173](http://127.0.0.1:5173/). Use a second browser profile to try a private party. Both servers run on this computer. Stop them with Ctrl+C. Set `GAME_PORT=5174 npm run play` if the game port is in use.

### Play on the same Wi-Fi

Run `npm run play:lan` on the computer hosting the game. Open the address it prints, choose **Play with friends → Host a lobby** and press **QR**. Friends on the same Wi-Fi can scan the code with their phone camera. They can also open the printed address and enter the room code. Everyone should use the default server in **Advanced**.

This mode serves a temporary production build and a local party server on one port. Use it on a trusted private network with device-to-device connections enabled. No public party service is required. The address uses HTTP, so browser sharing, clipboard and offline installation may be unavailable. If several interfaces are available, choose the `GAME_HOST` command for your Wi-Fi address. Ctrl+C stops hosting.

### Develop the game

For separate processes or a custom backend, start Vite and the party server in different terminals.

```sh
npm run dev
npm run server
```

On localhost the client looks for the party server on port `3001`. Test a party with separate browser sessions. To change the default server, set `VITE_SIGNALING_SERVER_URL` before starting Vite or building the client. A saved address in **Play with friends** → **Advanced** → **Signaling server** takes precedence. Clear that field to use the default again.

## Build and verify

| Command                | Purpose                                                                             |
| ---------------------- | ----------------------------------------------------------------------------------- |
| `npm run build`        | Type-check and create the production client in `dist/`                              |
| `npm run preview`      | Serve the built client locally                                                      |
| `npm test`             | Run the automated Node tests                                                        |
| `npm run verify`       | Check Svelte, lint, formatting, tests, TypeScript and the production build          |
| `npm run test:browser` | Exercise desktop, touch and four-player co-op with Playwright                       |
| `npm run qa`           | Run verification, browser gameplay tests, long playthroughs and balance simulations |
| `npm run release`      | Verify the web, party server and combined hosting packages in `releases/`             |
| `npm run test:release` | Extract the packaged archives and test them together locally                        |
| `npm run press`        | Capture the packaged game and bundle screenshots, key art and store copy            |

See [Contributing](CONTRIBUTING.md) for browser setup and individual suites. Follow the [release guide](docs/RELEASE.md) for server checks and deployment order.

For a single Node or Docker service, use the [combined package](docs/RELEASE.md#run-the-combined-package). It serves the game, party rooms and leaderboard on the same port. The separate archives support a static site and an independent party server.

## Project layout

- `src/core/` holds the entity-component system, Three.js renderer, game state, equipment registries, audio and profile storage.
- `src/systems/` handles movement, collisions, combat, encounters, loot and dives.
- `src/ui/` contains Svelte 5 menus, HUD, touch controls and hacking challenges.
- `src/core/net/`, `src/core/network.ts` and `src/core/rtc.ts` handle party state, snapshots and transport.
- `server.js`, `server/` and `shared/` implement the party server, score endpoints and shared protocol.
- `public/` contains the web app manifest, service worker, icons and textures.

## License

GeoFighters is licensed under the [MIT License](LICENSE).

Built by Marwan.
