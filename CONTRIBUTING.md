# Contributing to GeoFighters 2.0

## Issues and pull requests

Report bugs in the GitHub issue tracker. Include steps to reproduce, expected and actual behavior, operating system, browser version and input device. For co-op issues, include the party size, whether you hosted or joined, and the connection type shown in the HUD. Leave room codes and session credentials out of reports.

For a feature request, open an issue with the `enhancement` label and explain how it would help players.

1. Fork the repository and create your branch from `staging`.
2. Install dependencies with `npm ci` and reproduce the issue or behavior locally.
3. Add or update tests for the behavior you change.
4. Run the checks below and include the relevant results in your pull request.
5. Open the pull request against `staging`.

Contributions follow the [code of conduct](CODE_OF_CONDUCT.md).

## Development setup

Use Node.js 22.15+ on the 22.x line or Node.js 24+. The client requires WebGL 2.

```sh
npm ci
npm run play
```

This runs the client at `http://127.0.0.1:5173` and a private party server on an available loopback port. Set `GAME_PORT` to change the client port. Use separate browser profiles for different players. Host a lobby in one session and open the invite in the other. Clear any saved signaling server in **Advanced** first.

To try a phone or a second computer, use `npm run play:lan` on a trusted Wi-Fi network. It builds into a temporary directory and serves the game and the party endpoints on one private interface. `GAME_HOST` selects an assigned private IPv4 address. `GAME_PORT` sets the shared port. Open the displayed address to host and have the other player scan the QR code. A device using localhost can only reach itself.

To run the services separately, start `npm run dev` in one terminal and `npm run server` in another. The client defaults to `http://localhost:5173` and connects to port `3001` on localhost. You can point it at a different backend with `VITE_SIGNALING_SERVER_URL`.

For a solo debugging session, append `?debug` to the Vite URL, start a run, then press `Shift+Alt+D` for the debug panel or `C` to spawn a chest. Development and QA builds contain these tools. A normal production build excludes them.

## Code style and checks

Follow the existing TypeScript, Svelte and Three.js conventions. Read [AGENTS.md](AGENTS.md) before changing the entity system or multiplayer simulation. Run `npm run format` to apply Prettier and review the diff before committing.

```sh
npm run verify
```

This runs `npm run check` for Svelte, `npm run lint`, `npm run format:check`, `npm test` and `npm run build`. The build runs `npm run typecheck` before Vite. Use `npm run preview` to inspect the production client.

## Browser and gameplay tests

The Playwright suites build a temporary client and start a local party server. You can run them without a separate dev server. Install the browser once after installing dependencies.

```sh
npx playwright install chromium
npm run test:browser
```

Browser tests run silently. Chromium starts muted, the Firefox and WebKit tests keep the game output disconnected from the speakers, and the audio test measures the final mix with a silent worklet.

On macOS the harness defaults to installed Google Chrome. Set `GEO_CHROME_CHANNEL=''` for Playwright's Chromium headless shell. On a machine with software rendering, try `GEO_TEST_QUALITY=low`. Set `GEO_TEST_ARTIFACTS` to a directory outside the checkout to save screenshots. Browser tests silence speaker output. The audio suite measures the internal mix.

| Command                    | Coverage                                                                                     |
| -------------------------- | -------------------------------------------------------------------------------------------- |
| `npm run test:browser`     | First run, touch input, direct and relayed co-op, reload, revival, host transfer and rematch |
| `npm run test:guide`       | Field guide entries, keyboard focus and responsive layouts on desktop and small screens |
| `npm run test:cold`        | Cancellation, invite recovery, cold starts and unanswered WebSocket upgrades |
| `npm run test:seats`       | Sharing while hosting, reserved seats, rejoining during confirmation, refilling and launch |
| `npm run test:launch`      | Private invites, cancelled shares, the protocol countdown, late choices and a host departure |
| `npm run test:lan`         | One-port hosting on loopback, rendered invite QR decoding, touch join and live rally ping     |
| `npm run test:continue`    | Checkpoint restoration, boss state, tab ownership, storage errors and manual replacement |
| `npm run test:missions`    | Breaches, shared objectives, loot, interrupted upgrades and menu shield expiry               |
| `npm run test:profile`     | Auto-pick, score sharing, settings, save transfer, recovery and leaderboard behavior         |
| `npm run test:gamepad`     | Emulated standard gamepad navigation, combat, settings and hacking controls |
| `npm run test:quests`      | Quest rewards, wallet totals and duplicate claims across reloads                             |
| `npm run test:audio`       | Audio unlock, effects, mute and recovery after audio initialization fails                    |
| `npm run test:platform`    | Offline solo play, simulated portal integration and profile loading                          |
| `npm run test:update`      | Offline worker upgrades across tabs, progress retention and reload safety |
| `npm run test:conditions`  | Network delay, loss, reordering and transport fallback across the full scenario matrix       |
| `npm run test:burst`       | Release several seconds of real relay input and snapshots together, then check both seats and fresh movement |
| `npm run test:latency`     | Local input and peer movement timing on direct, impaired direct and relayed links           |
| `npm run test:polling`     | The same movement timing over HTTP with delayed requests, responses and acknowledgements   |
| `npm run test:arena`       | Arena unlock, selection, co-op hazards and touch layouts                                     |
| `npm run test:fields`      | All three floor panels, timed vault, expiry and transfer of authority |
| `npm run test:miniboss`    | Locked firing lanes, direct and relay peers, plus a host departure during a windup |
| `npm run test:arsenal`     | Base and evolved weapons across direct and relayed connections, plus host transfer           |
| `npm run test:recovery`    | Denied storage, graphics context loss, reconnects and host changes                           |
| `npm run test:last-pick`   | Immediate reload after an upgrade, as host and guest, on direct and polling connections      |
| `npm run test:horde`       | Four-player stress test with a large horde, a boss and a host change                         |
| `npm run test:uploads`     | WebGL buffer updates per frame in the production build |
| `npm run test:stability`   | Repeated runs on one page, entity cleanup and renderer resource counts                       |
| `npm run test:soak`        | Real-time solo playthrough                                                                   |
| `npm run test:party-soak`  | Real-time two-player run through results and return to the lobby                             |
| `npm run test:browser:all` | The browser suites above except the two extended timing runs, including both playthroughs  |
| `npm run test:balance`     | Offline simulations across fighters, seeds, arenas and movement strategies                   |
| `npm run qa`               | Verification, `test:browser:all` and balance simulations                                     |

For the additional mixed-engine test, install `npx playwright install chromium firefox webkit` and run `npm run test:engines`. The suite uses a production build and joins the same party from all three engines. A touch viewport emulates input and layout. Check physical phones and controllers before a public launch.

For a short comparison, pass comma-separated fighter IDs to the balance runner. Use `--fighters=all` for the full roster. The default is `cypher`.

```sh
node --import tsx tests/balance/run.ts --fighters=rail,nova --seeds=1 --styles=adaptive --seconds=20
```

In a POSIX shell, use `GEO_HORDE_LOSS=1 npm run test:horde` to inject delay and loss or `GEO_SOAK_RELAY=1 npm run test:party-soak` for a full run over the relay.

Use `GEO_SOAK_HTTP=1 npm run test:party-soak` to refuse WebSocket connections on the private test server and disable the direct link. The test confirms both browsers use HTTP polling at the start and finish. It expects only the local server's WebSocket handshake refusals in the browser console. Run `GEO_RECOVERY_HTTP=1 npm run test:recovery` to check polling reloads during a dive and a host transfer, then a longer transport outage.

Run `npm run test:relay-load` separately to exercise 12 simultaneous parties and their rematches. It starts a private server on loopback and uses 48 Socket.IO clients. Each sends simulated gameplay traffic at 30 Hz. The test checks room isolation, ordering, per-player delivery and cleanup. Its timing excludes rendering and Internet transit.

To test a TURN deployment, set `TURN_URLS` and `TURN_SECRET` in the environment of `npm run test:turn`. Use an isolated service with temporary test credentials. The test starts its own local party server, forces both browsers through TURN, inspects their selected ICE candidates and checks movement, pings and data transfer. It runs separately from the standard suite. Keep the shared secret out of client settings, logs and Git.

Run `GEO_SOAK_SQUAD=1 npm run test:party-soak` to play a full four-fighter match on Data Core with a mid-run host reload. The squad uses returning profiles and a mix of direct and relay connections. Add `GEO_SOAK_HTTP=1` to use polling for all four seats, including the host reload.

Run `npm run test:latency` and `npm run test:polling` separately on an idle machine. Each profile measures 24 keyboard movement starts per pilot. The HTTP test disables WebRTC, rejects WebSocket upgrades and adds 35 ms to each leg of each HTTP request. See [the local measurements](docs/QA.md#reading-the-network-measurements) for how to read the output. The extended timing and four-player playthroughs run separately from `npm run qa`.

Use `GEO_COLD_START=1 npm run test:cold` to hold the handshake for 55 seconds. Point `GEO_PREVIOUS_WEB_DIR` at the previous production `dist` when running `test:update` to exercise the v1 upgrade and legacy party. Set `GEO_COMPARE_WEB_DIR` to a baseline `dist` for a side-by-side upload measurement with `test:uploads`. Set `GEO_TEST_ARTIFACTS` to a separate output directory for each run to preserve screenshots.

## Release checks

After `npm run qa`, run `npm run release` to verify the build and write the web, server and combined ZIP files plus `SHA256SUMS` to `releases/`. Then run `npm run test:release` to exercise the extracted downloads on loopback. It tests the split site's subpath, the combined site's own endpoint, co-op and host departure. Packaging and archive tests are separate from `qa`.

After changing the menu artwork, run `npm run art` before packaging to regenerate the social image and key art. With a hardware WebGL 2 renderer, `npm run press` captures gameplay from the packaged archives and bundles store copy, screenshots, key art and capture metadata. The press command preserves the archived social image.

With the local party server running, `npm run check:server -- http://localhost:3001 http://localhost:5173` checks the API and allowed web origin without posting scores or opening a room. Use the [release guide](docs/RELEASE.md) for checksums, deployment and rollback.

## License

By contributing, you agree that your contributions will be licensed under the project's [MIT License](LICENSE).
