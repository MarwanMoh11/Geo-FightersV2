# GeoFighters 2.0 release guide

For the current Pages or Netlify site, upgrade the party server first and then publish the static game. The v2 server isolates rooms by protocol and accepts older clients in legacy rooms. A v1 server lacks seat recovery, synchronized rematches and host handoff.

For a new site, the combined package runs the game, rooms and scores at one origin. It has no dependency on the existing public party service. Choose one deployment layout per site. Friends who play on different party services cannot join each other's rooms.

## Build the candidate

Use Node 22.15+ on the 22.x line or Node 24+. From a clean checkout with the lockfile, run

```sh
npm ci
npx playwright install chromium firefox webkit
npm run qa
npm run test:engines
npm run test:latency
npm run test:polling
npm run test:relay-load
GEO_SOAK_SQUAD=1 npm run test:party-soak
npm run release
npm run test:release
(cd releases && shasum -a 256 -c SHA256SUMS)
```

On macOS the browser tests use installed Chrome by default. Set `GEO_CHROME_CHANNEL=chromium` to use Playwright's own copy, so opening or quitting your everyday Chrome can't interrupt a long run. The QA suite includes real-time solo and co-op runs. Use `GEO_HORDE_LOSS=1 npm run test:horde` to repeat the four-player stress test with dropped and delayed updates. Run `GEO_SOAK_RELAY=1 npm run test:party-soak` for a complete match through the Socket.IO fallback. Add `GEO_SOAK_HTTP=1 npm run test:party-soak` and `GEO_RECOVERY_HTTP=1 npm run test:recovery` for sites where a proxy might block WebSockets. Capture images with `GEO_TEST_ARTIFACTS=/tmp/geo-qa`. See the [test report](QA.md) for the scope and limitations of local testing.

`npm run release` runs the fast checks again, builds the production clients, validates their offline caches and reads back each archive. It writes these files to `releases/`.

| File | Destination |
| --- | --- |
| `geofighters-2.0.0-server.zip` | Extract at the root of the Node or Docker service. |
| `geofighters-2.0.0-web.zip` | Upload to the static game host with `index.html` at the archive root. |
| `geofighters-2.0.0-selfhost.zip` | Deploy to one Node service or Docker container with the game at the site root. |
| `SHA256SUMS` | Check all three packages against the tested files. |

Extract each release into an empty directory. ZIP entries have reproducible dates based on their contents so incremental builders can detect changes even when file sizes stay the same. Use the package checksum to identify the release. Avoid copying just the files with newer dates.

The static web package defaults to the project's Pages and Netlify party endpoint. To change it, export `VITE_SIGNALING_SERVER_URL=https://party.example.org` before building. The combined build uses the page's own origin. For a custom web domain, export `VITE_GAME_HOSTS=play.example.org` with comma-separated exact hostnames. Set `VITE_PUBLIC_GAME_URL` to the public game directory, including any subpath, for link previews. Client variables are public. A saved override under **Play with friends → Advanced** takes priority. Test the published default in a new browser profile.

## Run the combined package

Extract the self-host archive to an empty directory. From that directory, run

```sh
npm ci --omit=dev --ignore-scripts
npm start
```

Open [localhost:3001](http://localhost:3001/) on that computer. The service listens on all interfaces by default. For Docker, build the included Dockerfile and publish port 7860. The process serves only the packaged game files listed in `server/site/files.json`. It keeps the API routes and Socket.IO on the same port. No Vite server or client build is needed on the host.

For deployment, follow the storage, proxy and origin steps below. For your own domain, rebuild the package with the hostname in `VITE_GAME_HOSTS` and the HTTPS URL in `VITE_PUBLIC_GAME_URL`. The browser checks the host before starting. Forward the entire HTTPS origin, including WebSocket upgrades, to the running service. Set `ALLOWED_ORIGINS` to the exact public origin. Use that same HTTPS origin for both arguments of `npm run check:server`. Keep the score file outside the build directory. Replace the whole package for updates. Switching sites or ports creates a different browser storage scope, so offer players the profile export option before a move.

## Prepare listing assets

If you changed the illustrated menu, run `npm run art` before building the release. Review the resulting social card in `public/icons/share.jpg`. On a machine with hardware WebGL 2 support, run the following after packaging.

```sh
npm run press
(cd releases && shasum -a 256 -c PRESS-SHA256SUMS)
```

The press ZIP contains [store copy](PRESS.md), key art in three shapes, the packaged share image and unedited screenshots of a local match. The included `captures.json` identifies the exact web archive and test renderer. Keep the press files separate from the playable upload.

## Deploy the server

1. Keep the previous server image and web archive. Back up the score file. Schedule any restart between sessions because current rooms live in the running process.
2. Run one always-on instance near your players. With Node, run `npm ci --omit=dev --ignore-scripts` then `npm start`. The Dockerfile runs as the node user and listens on port 7860. The plain Node default is 3001. Match the platform port and mount a writable persistent directory for the score file.
3. Expose HTTPS at the origin root. Forward WebSocket upgrades and HTTP polling to `/socket.io/`. Also serve `/health`, `/ice` and `/leaderboard`. Keep proxy idle timeouts above the heartbeat window. Scaling to independent replicas would split room membership and scores.
4. Supply the server settings through the hosting environment. For local testing only, copy the example environment file, edit it and run `node --env-file=.env server.js`.
5. From the checkout or extracted server, run the read-only check against each web origin. It verifies the protocol, origin headers, ICE configuration shape and leaderboard without publishing a score or creating a room.

```sh
npm run check:server -- https://marwanmo11-geofighters-signaling.hf.space https://marwanmoh11.github.io
```

The check reports score storage from the `scores` field on `/health`. A durable deployment should report `file` and retain scores after a restart. The value `memory` indicates a temporary board. The read-only check can detect a missing parent directory or a reported write failure. Verify the actual volume by saving a test result and restarting on a private staging service.

If the status is `error`, play continues with an in-memory board and the preflight fails. Inspect the mount, file contents and permissions. When a missing directory becomes available, the next submission checks for a previous board and merges it with scores held in memory. An unreadable board is left untouched. Preserve the file, repair it offline and restart before opening traffic. A restart discards any unsaved in-memory entries.

| Server setting | Purpose |
| --- | --- |
| `PORT` | Listening port assigned by the host. |
| `ALLOWED_ORIGINS` | Comma-separated browser origins, including scheme and optional port. Use the actual iframe origin for a portal. An empty value accepts all origins. |
| `LEADERBOARD_FILE` | Writable file path. The container defaults to `/data/leaderboard.json`. Without durable storage a restart or replacement can lose rankings. |
| `TRUST_PROXY_HOPS` | Leave unset when the proxy reaches the server over a private network. The server then reads the player's address from `X-Forwarded-For` so each player has a separate rate limit. If a trusted proxy has a public address, set the actual number of hops. Use 0 to ignore forwarding headers. |
| `TURN_URLS` | Optional comma-separated `turn:` and `turns:` URLs for a compatible TURN service. |
| `TURN_SECRET` | Server-only shared secret configured on that TURN service. The browser receives temporary credentials valid for one hour. |

An empty ICE list leaves direct WebRTC and the Socket.IO relay available. To check allocation, run `npm run test:turn` in the source checkout with both TURN variables supplied by the test environment. Confirm actual TURN connectivity on different networks. A successful HTTP preflight does not measure gameplay latency or prove a TURN allocation. Keep server and TURN usage within the operator's capacity. Check connection rates, dropped frames, outgoing bandwidth and room counts before expanding traffic.

## Publish the browser game

- For Pages, `main` runs the build, checks and browser smoke test before upload. Netlify uses `netlify.toml`. Check the configured endpoint in both places if it changes.
- Upload the complete static directory together. Preserve the relative asset paths. Use HTTPS with the correct MIME types. Revalidate `index.html`, `sw.js` and the manifest. Hashed assets may be cached immutably. Keep the previous hashed assets available while older sessions finish.
- The worker stores one complete release per deployment scope. Apply a waiting update from the menu with other game tabs closed. Verify offline solo after a successful online visit. Co-op and scores need a connection.
- The web archive includes the license notices and environment credits. Keep them in every redistribution. Publish only the web archive to arcade portals.

## Before opening traffic

- On real desktop and mobile hardware, check first launch, audio unlock, safe areas, controls, portrait and landscape, reduced motion, reduced flashes, readable HUD and a complete boss fight. Pause a solo run, choose **Save and quit**, reload offline and resume. Check that importing a profile warns about clearing the solo checkpoint.
- Create a party on one network and join from another. Check an invite, ready states, four pilots, one device on cellular, a backgrounded tab, a reconnect within 90 seconds, host departure, a revival, extraction and a rematch. Play once with direct WebRTC blocked to check the server relay.
- On the selected portal, check the live SDK, gameplay start and stop, ad cancellation, rewarded claim, audio restoration, cloud save and preference reset. Local automated tests use a simulated portal.
- Confirm the store listing, asset rights, age rating, privacy details, player support contact and moderation process with the publisher. By default, runs lasting at least 30 seconds post publicly as `ANON`. Players can choose **Callsign** or **Off** for future submissions. Party members see one another's callsigns. Treat the rankings as casual because the game accepts client-submitted results. The host controls combat in friend lobbies.

## Rollback

Restore the previous static release as a complete set and revalidate its worker. Keep the v2 server running while cached v2 clients finish. Restore the earlier service only after v2 sessions drain and older clients have been tested. Stop writes before restoring a score backup. Recheck the default endpoint and play a short party run after any change.
