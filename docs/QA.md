# GeoFighters 2.0 playtest report

This report covers the local candidate based on `main` at `1773dc5`. The test machine was an Apple M5 Mac with 16 GB of memory and Node.js 22.23.2. All multiplayer games used a private server and separate browser sessions. No test scores went to the public board.

## Release status

**Update the public party server before publishing to Pages or Netlify.** A read-only check of the configured service at `marwanmo11-geofighters-signaling.hf.space` did not receive a JSON health response declaring protocol 2. The packaged service implements the required protocol. Run the origin checks in the [release guide](RELEASE.md) after deployment. The combined archive runs the entire game and party service at one origin and can be hosted independently.

The measurements below describe local runs and injected network conditions. Real Internet routes, TURN capacity, server cold starts and individual devices can add delay. A real two-network match, physical phone and controller checks, a listening pass and a live portal review remain launch checks.

## How to reproduce

Start with a clean checkout, `npm ci` and `npx playwright install chromium firefox webkit`. At this revision, `npm run qa` includes static checks, 282 automated Node tests, a production build, 27 browser suites and nine balance simulations. The long playthroughs use real time. The contributor guide in the source repository lists the smaller suites. Set `GEO_TEST_ARTIFACTS` to a different directory for each run to save captures.

The three-engine, full four-player, full relay, forced TURN, extended latency, cold-start, previous-release and 32-run roster checks are additional runs. These observations include repeated playtests during development. Exact gear, elapsed times, scores and throughput can vary.

The browser harness creates a temporary build, server and score store. Normal production builds exclude the development controls. The long playthroughs use clicks and keys and read the rendered HUD. The shorter fault and stress tests can arrange specific encounters or intercept packets in a QA build. None of these tests accelerate the game clock during a long playthrough.

### Full matches

A solo pilot in The Pit defeated System Corruption, extracted at **8:33** and finished at level 105 with 71,202 kills. The test read the available choices, picked upgrades, moved and used Overclock through the regular controls.

A pair of Cyphers connected through direct WebRTC won at **8:48**. The host rescued the guest at 1:49. The guest returned the favor at 5:27. Both reached level 106 and saw the same two scores. The browsers saved 22,716 and 19,435 credits in the respective wallets and returned to the original lobby.

Two Cyphers also finished through the Socket.IO relay at **8:33**, both at level 99. With WebRTC disabled and WebSocket upgrades rejected by the test server, two pilots won over HTTP polling at **8:36**. Both reached level 101. A second polling run finished at **8:12** with both at level 98. The pilots saw identical results and banked the amounts shown in their own reports. The server and both clients agreed on the original host for the return to the lobby.

An earlier HTTP-only run finished with the guest holding the return-to-lobby control. Both results and payouts matched. That test expected the original host and failed. The test now records transport interruptions and hidden tabs and checks the displayed leader against the server. A separate regression test reproduced a handoff when an otherwise connected host switched apps outside combat. The server now keeps that host in the lobby and on the scoreboard. The specific trigger in the earlier run was unconfirmed.

On Data Core, four players using Cypher, Lash, Nova and Titan defeated System Corruption at **8:44**. Two direct links and one Socket.IO relay shared the same room. One browser used a 390 × 844 touch viewport. The starting host reloaded at 3:05 and returned to seat 1 with the same gear and ranks while another pilot led the game. The party made three rescues.

All four players finished at level 97. Each browser showed the same four kill counts and awarded its own credits. Each saved loadout and run record matched its owner's result. The test checked one submission per player on a private leaderboard and a return to the same lobby. Repeat with `GEO_SOAK_SQUAD=1 npm run test:party-soak`.

In a separate four-player match over HTTP polling, the original host rejoined seat 1 in 508 ms at 3:05 with the same gear. The squad won at **9:03** and all four pilots reached level 95. One automated pilot spent several minutes down before a rescue at 7:26. That led to an optional assist for downed pilots. Release movement and ping to follow a teammate around cover. Repeat the full match with `GEO_SOAK_SQUAD=1 GEO_SOAK_HTTP=1 npm run test:party-soak`.

### Online play

- **Same Wi-Fi mode.** Used a temporary production build and proxied the party endpoints on one port. `npm run test:lan` uses a hostname mapped to loopback inside Chrome. An independent QR reader decoded actual desktop and 320 × 568 browser screenshots. A second browser followed the decoded URL, joined the intended party and received an in-game signal. The link omitted unrelated parameters and fragments. Repeat on a real phone and local network before launch.
- **Joining and recovery.** Exercised invitations, cancellation, readiness and the launch countdown. Four clients used direct WebRTC and the Socket.IO fallback in one party. A game survived an interrupted hack, host page reload, frozen renderer and a separate 39-second transport outage. A cold-start fixture held a new handshake for 55 seconds after a cancelled attempt. The room code survived and one retry succeeded. A separate test left a WebSocket request unanswered. The client joined by HTTP in 3.06 seconds. In a three-player match the test held the upgrade until combat, then observed live input and snapshots on both transports without a second seat.
- **Lobby reservations.** The host kept control through a simulated app switch longer than the combat handoff delay. Tested two identical callsigns, one offline, and checked that returning cancelled the host's confirmation. Only a current offline reservation could be released. A new pilot took that seat and the party launched. The server rejects a guest's request and ignores a stale confirmation or a request during play.
- **HTTP polling reloads.** In a six-reload trial, four reloads waited 14.7 to 20.5 seconds for the old HTTP connection to time out. The outgoing page now saves a one-use handoff key when the browser discards it. The same trial took 0.55 to 2.72 seconds per reload. A separate recovery run took 574 ms for a guest in a dive and 562 ms for a host. A duplicated tab cannot claim an active seat with a copied ticket. Closing a process without a page lifecycle event can still require a transport timeout. Repeat with `GEO_RECOVERY_HTTP=1 npm run test:recovery`.
- **Last upgrade.** A four-player HTTP run lost one Monowire Lash rank on host reload. A two-player test reproduced the problem with a Pulse Repeater. Equipment changes now travel on several consecutive updates. A departing tab also saves the selection with its temporary seat ticket. The game accepts only matching, previously unspent level choices for that pilot and run. After the fix, `npm run test:last-pick` retained exact gear, ranks and seat IDs on immediate host and guest reloads over both direct and polling connections. Node tests cover the original level 33 loadout, weapon clocks and rejection of conflicting or unearned rewards.
- **Identity and rewards.** Tested four identical callsigns, a replacement in the open slot, personal armor, damage, weapons, chest rolls, revives and quest credits. Stable seat numbers stayed with the remaining pilots across a change of host and a rematch. A short run with a different finishing hit for each player produced the correct individual report. A touch guest kept steering through two adjacent chests, received eight upgrades and retained the gear through a reload.
- **Rescue.** Exercised assisted drift around cover in both arenas at 20, 60 and 144 Hz. A real three-browser party placed a touch pilot and the rescuer on opposite sides of a Data Core pillar. The pilot tapped Ping, went around the pillar and reached the rescuer through the relay. The original host left at 61% progress. The new host finished the same revive. A separate touch test checked that manual steering immediately took control.
- **Combat.** Checked all 17 base weapons and 17 evolutions with both direct and relay guests. A mid-attack host departure produced one delayed detonation. Another handoff during the Overseer's warning preserved the eight firing lanes and produced one burst. A timed vault kept its remaining lifetime. Tested strike damage and all three floor panels.
- **Late combat updates.** One playtest counted a second volley on a peer. A guest could expire a shot just before receiving its final active snapshot. The guest now predicts timed objects for up to 125 ms, stops bolts at cover and waits for the host to remove them. Tests at 20, 60 and 144 Hz kept the same bolt, shockwave and floor panel through a 300 ms gap. A promotion resumed at the confirmed position and age. The browser test counts eight distinct bolts on each peer and watches another quarter-second of game time after they disappear.
- **Interoperability.** Joined a single party from Chromium, WebKit and Firefox. After the host exited, the other two browsers continued and exchanged a rally ping. Two older clients built from the deployed revision also started a match together on the new server in their own legacy room. In the opposite direction, two new clients on an archived v1 server saw the older-server notice and exchanged pings through both direct and relayed matches. Host migration, seat recovery and rematches still require protocol 2.
- **TURN.** For `npm run test:turn`, two Chrome sessions received short-lived credentials through the party server and connected to a private coturn service over TCP. The harness prohibited direct ICE routes. Both selected candidate pairs reported a relay at each end, and both directions transferred data during movement and a rally ping. This covers TURN allocation and gameplay separately from the Socket.IO fallback.
- **Container deployment.** The Linux arm64 image ran as the unprivileged Node user with a read-only root and a writable volume at `/data`. Four clients shared a binary frame over WebSockets and HTTP polling. The origin checks allowed the Pages site and rejected an unlisted site. The combined image served all 35 game files byte-for-byte. Three browsers entered the arena without a server override and two stayed in play after host exit. After 12 concurrent score submissions, replacing the container preserved all 12 entries in order.

### Reading the network measurements

`npm run test:latency` moves a host and guest in opposite directions, lets them settle and then reverses direction. The timer starts at a browser key event. Local movement is the first animation-frame sample that moves over 0.025 game units in the requested direction. Remote movement uses the corresponding observation by the other client. These measurements exclude keyboard hardware and display scanout.

Snapshot age measures the interval from the host sending a simulation update to the guest applying the matching update. A snapshot gap is the time between successive accepted updates. A player can move immediately on their own machine while waiting for another pilot's next update.

- The direct fault profile adds 45 ms of delay with up to 15 ms variation in either direction. It drops every tenth gameplay message and delays every seventh message by an extra 210 ms unless it was dropped.
- The relay profile adds 65 ms of delay with up to 20 ms variation at server ingress and omits every tenth volatile update. It preserves ordered delivery and leaves reliable decisions alone.
- `npm run test:polling` disables WebRTC, refuses WebSocket upgrades and delays every HTTP request and response by 35 ms apiece. This includes the acknowledgements that must arrive before the next write.
- `npm run test:conditions` tests one-way and two-way interruptions, both complete blackouts and cases where probes continue but gameplay stops. It checks fallback and return to direct play, sequence order, final positions and identity.

Each row includes 24 movement starts per pilot. Columns show milliseconds. P95 is the 95th percentile. In a pair of numbers, the first value tracks a keypress by the guest and the second a keypress by the host.

| Route | Local movement P95 | Seen by peer, median | Snapshot age P95 | Snapshot gap P95 | Matched snapshots |
| --- | ---: | ---: | ---: | ---: | ---: |
| Direct on loopback | 16.5 / 16.8 | 27.7 / 29.8 | 3.4 | 35.0 | 705 |
| Direct with faults | 15.4 / 16.4 | 74.1 / 76.9 | 66.7 | 92.4 | 536 |
| Socket.IO with faults | 14.7 / 15.3 | 94.3 / 95.7 | 90.8 | 58.6 | 630 |
| HTTP polling with delay | 13.8 / 14.5 | 119.7 / 127.3 | 180.6 | 150.0 | 268 |

Accepted input and snapshot sequences never went backward. Both clients agreed on the final horizontal position after each profile. Neither direct profile sent duplicate frames over the server during normal movement. In the longer test, cutting direct traffic in both directions caused a 281 ms snapshot gap and a 283 ms input gap. Direct play delivered five updates within 356 ms of clearing the fault. Players may notice a pause during a handoff.

The six shorter interruptions included one-way faults while connection probes still worked. The largest gap in accepted snapshots or input was 243 ms, down from 501 ms before adding a brief relay backup during gameplay stalls. A separate 48-start test compared movement before and after sending direction changes earlier. The median time until the guest saw the host move changed from 31.5 to 27.4 ms and P95 from 38.8 to 33.8 ms. Both comparisons used earlier local builds of this candidate.

On HTTP polling, Socket.IO could split a snapshot header and its binary payload across consecutive requests. With the same 35 ms delay on each leg, the guest originally saw the host move after a median 322.7 ms. Snapshot age P95 reached 743.9 ms and failed the timing check. When both ends support it, polling now sends the encoded payload and header together. The test observed 328 single-request updates and no separate attachments. The median fell to 127.3 ms. WebSockets still carry binary snapshots. Mixed-client tests cover both formats, transport upgrades and the 512 KiB decoded size limit.

### Relay load and room isolation

A four-browser boss wave under heavy machine load exposed a disconnect. Several seconds of queued input could arrive together. The server counted each excess frame as a separate violation and removed the relay player after eight. A focused test reproduced that disconnect. The server now discards excess replaceable updates within a separate burst allowance. The forwarding rates stay the same. Sustained overload and malformed packets still cause a disconnect.

`npm run test:burst` held 188 guest inputs and then 138 host updates before releasing each group at once. The server discarded 48 packets in each group. After release, fresh movement of half a game unit was visible to the other player within 147 ms and 122 ms respectively. The same sockets, seats and host continued, and a squad ping arrived. Room tests check that a reliable reward can pass during throttling and that a fresh checkpoint replaces the old one. The original boss-wave test passed on repeat with all four seats, a host change and one victory for each remaining pilot.

`npm run test:relay-load` runs the party server in a local worker with 48 simulated players in 12 private rooms. Every room plays two 15-second rounds with a return to the lobby between them. Hosts send 30 binary updates per second. A 48 KiB checkpoint replaces an 8 KiB update once a second. Each guest returns 30 inputs per second. The server forwarded 82.6 Mbps of snapshot payload across the rooms, excluding protocol overhead.

All 32,400 snapshot deliveries and 32,400 inputs arrived in order and in the correct rooms. The server retained zero rooms and zero clients after exit. Snapshot forwarding P95 was 2.81 ms in the first round and 2.48 ms in the rematch. Input forwarding P95 was 1.97 ms and 1.70 ms. This test measures local Socket.IO traffic with synthetic payloads. It excludes gameplay, rendering, hosting limits and Internet transit.

### Independent server review

A separate read-through before release found four defects. Each fix has a regression test that fails on the earlier code.

- **Server crash.** A message nested thousands of levels deep passed the size limit and then overflowed Socket.IO while it was being forwarded. A few of them ended the process and every live room. The server now refuses messages nested more than 24 levels deep and disconnects the sender.
- **Lobby lockout.** Reserved rooms outlive their creator's connection for 90 seconds, so one script filled all 2,000 in about five seconds. A full service now gives up the oldest room with nobody online. Rooms with a connected player are never displaced.
- **Double payout.** A pilot who reconnected on the co-op results screen and then reloaded was paid a second time. `npm run test:quests` now repeats that sequence and compares the wallet, lifetime stats and run history.
- **Shared rate limits.** Behind a proxy, every player counted against the same score and TURN limits unless the hop count was set by hand. The server now reads the player's address from a private-network proxy by default. The forwarding chain on the live host still needs to be confirmed after deployment.

The review read the co-op and save code without testing it in a browser. It did not cover the solo checkpoint, service worker or release scripts.

### Rendering, input and audio

- **Software rendering.** In Chromium's headless shell on this Mac, the original Auto selection timed out in one lobby test. With a longer test timeout, the browsers took 14.76 seconds from pressing Start until both displayed two seconds of combat. Auto now recognizes known software renderers on the existing WebGL context and starts at reduced resolution without bloom or shadows. The same test took 3.97 seconds after tuning. This includes menu animation, protocol selection and gameplay. It is a single local before-and-after measurement. Manual quality settings still take priority.
- **Stress scene.** `npm run test:horde` puts four browsers in a boss wave with 2,350 additional enemies, 410 XP drops and 48 incoming shots. With 2,304 enemies active in the simulation, all four tabs measured 60 frames per second and a P95 frame interval of 17 ms. Distance culling reduces the visible count. The host sent an estimated 6.51 Mbps across three peers, 59% less than the full frame payloads. This estimate excludes transport overhead. The party also survived a simulated 16 KiB channel limit and a host transfer. Repeat with `GEO_HORDE_LOSS=1` for delay, loss and reordering.
- **GPU updates.** `npm run test:uploads` counts bytes passed to WebGL 2 `bufferSubData` while the clock reads 0:01 and 0:02 on High. In paired runs, median writes fell from 1,270,624 to 7,096 bytes per frame after switching to occupied instance slots, a 99.4% reduction. The baseline was a local build immediately before that optimization. This measures partial buffer writes only. Texture uploads, video memory use and frame time are separate measurements.
- **Recovery.** Tested denied browser storage, WebGL context loss, offline restart and checkpoint recovery. Eight consecutive runs reused a single page and renderer. After each reset there was one canvas and one entity. The test limits variation in warmed geometry, texture, program and scene node counts.
- **Victory.** At the time limit the game showed “Arena secured”. After a boss kill it showed “Boss destroyed”. Keyboard, touch and controller could skip the reveal. A guest skipped independently while the host waited. Reduced motion and reduced flashes each bypassed the sequence. Solo extraction went straight to the results after the choice.
- **Controls.** Checked keyboard and emulated touch, portrait and landscape, left-handed layout, a standard gamepad input fixture, unplug recovery and browser denial of gamepad access. The guide test reaches all twelve enemy profiles at 320 × 568, 844 × 390 and 1440 × 900. Physical device behavior still needs verification.
- **Audio.** A Web Audio worklet sampled stereo PCM after the final shaper with no speaker output. The test checks sound unlock, recovery from failed initialization, all 34 weapon profiles and independent mute paths. A dense volley produced 219,136 stereo frames at 48 kHz with 0.6957 peak and 0.1564 RMS on a scale of 0 to 1. The meter recorded zero missing samples. Both the volume and portal mute tests measured zero peak and RMS. A human listening pass is still needed.

### Progress and compatibility

- Verified separate daily runs, one payout per quest, profile export, rejected invalid files, confirmed replacement, undo, solo resume and single-tab ownership. Checked score privacy choices, network errors and leaderboard retry against a temporary store.
- The preflight detected a missing storage directory before the first submission. After a delayed mount, the earlier leaderboard and in-memory results merged once even when three pilots finished concurrently. A damaged file remained untouched in both startup and delayed-mount tests.
- With `GEO_PREVIOUS_WEB_DIR` pointing to a build of `1773dc5`, `npm run test:update` upgrades the earlier offline worker while preserving a callsign, unlocked fighter and currency. The fixture explicitly registers the old worker so it can test an installed game even if the old load handler misses the registration event. A separate update waits for active play and another open tab before reloading and resuming offline.
- The portal fixture exercises delayed loads, save conflicts, gameplay signals, ad completion, error handling and duplicate callbacks. It uses a simulated SDK. Test the actual portal before enabling ads.

### Balance

The balance harness uses the gameplay systems with fixed steps and seeded random streams. The adaptive pilot considers nearby enemies, loot and visible arena hazards. Idle and orbit pilots remain simple baselines. No human win rate can be inferred from the small sample.

For the opening in The Pit, the Cypher orbit pilot survived the first minute on all 48 seeds and reached 75 seconds on 45. Its median time to level 2 was 6.4 seconds. A separate comparison forced one protocol at a time in an isolated copy of the harness for seeds 1 through 32. With Glass Kernel, four pilots fell in the first minute. With Vampiric Cache, all 32 reached 75 seconds. Both groups finished at a median level of 13.

As a result, the first regular solo draft after the flight briefing offers Vampiric Cache first, with two alternatives. The tutorial suggests it without selecting it. A 64-seed test checks every initial card position, unique choices, the random stream and the exclusions for co-op and daily runs. The browser tests try the suggested card on desktop and a different card on touch. Later drafts use the full random pool.

Across eight fighters, two arenas and two seeds, the adaptive pilot scored 31 boss kills and a single win by survival. Byte reached ten minutes with 85.3 HP in The Pit on seed 2. Both Flux runs on Data Core ended in a boss kill with 75 HP remaining.

```sh
npm run test:balance -- --arenas=pit,data_core --fighters=all --styles=adaptive --seeds=1,2 --seconds=600 --jobs=1
```

In an earlier replay, the adaptive pilot ignored leak panels and orbital strike warnings. Those hazards accounted for 168 of the 170 HP lost in two Flux defeats. Changing only the pilot's steering let both runs reach 4:15 with 79 and 85 HP. Moving differently also changes later random outcomes. Flux retained the original stats.

## Archive verification

`npm run release` builds the static site, party server and combined package. `npm run test:release` checks the archive hashes, unpacks each deployment, installs the production dependencies and runs protocol and origin checks. It tests both the Pages subpath and a single service at the site root. For each layout, three browsers enter combat and the remaining two continue after the leader exits. `npm run press` repeats the archive test and captures the production HUD. The press manifest identifies the web archive by SHA-256.

A cached Docker rebuild initially kept an older `index.html`, `sw.js` and `files.json`. Each file changed but kept the same size and fixed extraction time. That left the new image pointing to a missing bundle. The release script now derives each ZIP timestamp from the file contents. Three successive builds in the same directory with the same Docker cache matched every packaged server and game file. Archives made in four time zones were byte-identical. Removing the game index from a test package caused the image build to fail before startup.
