<script lang="ts">
  // GRID RUNNER — pilot a packet through a braided circuit maze: timer,
  // sequence-locked gates, BFS antivirus chasers, optional fog. Touch-first:
  // swipe to step, hold the on-screen D-pad to run; WASD/arrows on desktop.
  import { onMount, untrack } from 'svelte';

  interface Props {
    sec: number;
    overclock: boolean;
    mercy: boolean; // BYTE: first antivirus contact freezes it
    running: boolean;
    variant: 'chase' | 'fog';
    /** First time playing this game — show live on-board guidance. */
    coach?: boolean;
    win: () => void;
    fail: () => void;
    flash: (msg: string) => void;
  }
  let { running, coach = false, win, fail, flash, ...rules }: Props = $props();
  // Each breach mounts a fresh game. Keep its rules fixed as the shell changes phase.
  const { sec, overclock, mercy, variant } = untrack(() => ({ ...rules }));

  const COLS = 13;
  const ROWS = 9;
  const DIRS4 = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ] as const;

  const fog = variant === 'fog';
  let chaserCount = variant === 'chase' ? 1 + (sec >= 2 ? 1 : 0) : sec >= 3 ? 1 : 0;
  if (overclock) chaserCount += 1;
  const gateCount = sec >= 1 ? (sec >= 2 ? 2 : 1) : 0;
  const chaserInterval = sec >= 2 ? 0.38 : 0.46;

  // --- MAZE (odd-grid recursive backtracker, braided so loops exist) ---
  function generateMaze(): number[][] {
    const g: number[][] = Array.from({ length: ROWS }, () => Array(COLS).fill(1));
    const stack: [number, number][] = [[1, 1]];
    g[1][1] = 0;
    while (stack.length) {
      const [r, c] = stack[stack.length - 1];
      const dirs = [
        [-2, 0],
        [2, 0],
        [0, -2],
        [0, 2],
      ].sort(() => Math.random() - 0.5);
      let carved = false;
      for (const [dr, dc] of dirs) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr < 1 || nr >= ROWS - 1 || nc < 1 || nc >= COLS - 1 || g[nr][nc] === 0) continue;
        g[r + dr / 2][c + dc / 2] = 0;
        g[nr][nc] = 0;
        stack.push([nr, nc]);
        carved = true;
        break;
      }
      if (!carved) stack.pop();
    }
    for (let r = 1; r < ROWS - 1; r++) {
      for (let c = 1; c < COLS - 1; c++) {
        if (g[r][c] !== 1 || Math.random() >= 0.35) continue;
        if ((g[r - 1][c] === 0 && g[r + 1][c] === 0) || (g[r][c - 1] === 0 && g[r][c + 1] === 0)) {
          g[r][c] = 0;
        }
      }
    }
    return g;
  }

  function bfs(g: number[][], sr: number, sc: number): number[][] {
    const dist: number[][] = Array.from({ length: ROWS }, () => Array(COLS).fill(-1));
    dist[sr][sc] = 0;
    const q: [number, number][] = [[sr, sc]];
    for (let i = 0; i < q.length; i++) {
      const [r, c] = q[i];
      for (const [dr, dc] of DIRS4) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) continue;
        if (g[nr][nc] === 1 || dist[nr][nc] !== -1) continue;
        dist[nr][nc] = dist[r][c] + 1;
        q.push([nr, nc]);
      }
    }
    return dist;
  }

  const start = { r: 1, c: 1 };
  const exit = { r: ROWS - 2, c: COLS - 2 };
  const grid = generateMaze();
  const distFromStart = bfs(grid, start.r, start.c);

  const path: [number, number][] = (() => {
    const p: [number, number][] = [];
    let r = exit.r;
    let c = exit.c;
    while (!(r === start.r && c === start.c)) {
      p.push([r, c]);
      for (const [dr, dc] of DIRS4) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) continue;
        if (distFromStart[nr][nc] === distFromStart[r][c] - 1) {
          r = nr;
          c = nc;
          break;
        }
      }
    }
    return p.reverse();
  })();

  function pathCell(frac: number): [number, number] {
    const i = Math.max(0, Math.min(path.length - 2, Math.round(path.length * frac)));
    return path[i];
  }

  const ARROWS = ['↑', '↓', '←', '→'];
  const ARROW_NAMES = ['Up', 'Down', 'Left', 'Right'];
  function randomSeq(len: number): string[] {
    return Array.from({ length: len }, () => ARROWS[Math.floor(Math.random() * 4)]);
  }

  let player = $state({ r: start.r, c: start.c });
  let byteFreeze = $state(mercy);
  let activeGate = $state<number | null>(null);
  let gates = $state(
    Array.from({ length: gateCount }, (_, i) => {
      const [r, c] = pathCell(gateCount === 1 ? 0.55 : i === 0 ? 0.4 : 0.75);
      return { r, c, seq: randomSeq(4), progress: 0, open: false };
    }),
  );
  let chasers = $state(
    (() => {
      const spots: { r: number; c: number; d: number }[] = [];
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          if (grid[r][c] === 0 && distFromStart[r][c] >= 8 && !(r === exit.r && c === exit.c)) {
            spots.push({ r, c, d: distFromStart[r][c] });
          }
        }
      }
      spots.sort((a, b) => b.d - a.d);
      return Array.from({ length: chaserCount }, (_, i) => {
        const s = spots[Math.min(i * 2, spots.length - 1)] ?? { r: exit.r, c: exit.c };
        return { id: i, r: s.r, c: s.c, frozen: 0 };
      });
    })(),
  );

  /* Coaching breadcrumbs: a live BFS-downhill route from wherever the player
     actually is to the exit, not a fixed path — wander off and the trail
     re-points from your new cell, so it teaches "read the maze toward the
     green" instead of memorising one line. Capped at a few cells so it hints
     a direction rather than solving the maze for you. */
  const distToExit = bfs(grid, exit.r, exit.c);
  const BREADCRUMBS = 5;
  const trail = $derived.by(() => {
    if (!coach) return [] as [number, number][];
    const out: [number, number][] = [];
    let r = player.r;
    let c = player.c;
    for (let i = 0; i < BREADCRUMBS; i++) {
      const d = distToExit[r][c];
      if (d <= 0) break;
      let moved = false;
      for (const [dr, dc] of DIRS4) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) continue;
        if (distToExit[nr][nc] === d - 1) {
          r = nr;
          c = nc;
          out.push([r, c]);
          moved = true;
          break;
        }
      }
      if (!moved) break;
    }
    return out;
  });

  function gateAt(r: number, c: number) {
    return gates.find((g) => g.r === r && g.c === c);
  }
  function visibleCell(r: number, c: number): boolean {
    if (!fog) return true;
    if (r === exit.r && c === exit.c) return true;
    return Math.max(Math.abs(r - player.r), Math.abs(c - player.c)) <= 2;
  }
  /* Cell geometry for the sprite layer.
     The packet/chasers/breadcrumbs are absolutely positioned, so a naive
     `left: c/COLS * 100%` resolves against the grid's PADDING box and ignores
     the 2px gaps entirely — the sprites drew a full cell wider than the cells
     themselves and crept out of alignment across the board, so the packet
     visibly overlapped walls it wasn't standing on. These calcs subtract the
     gutters first, and the sprite layer is inset to the content box. */
  const GAP = 2; // must match .gr-grid `gap`
  const CELL_W = `calc((100% - ${(COLS - 1) * GAP}px) / ${COLS})`;
  const CELL_H = `calc((100% - ${(ROWS - 1) * GAP}px) / ${ROWS})`;
  function posStyle(r: number, c: number): string {
    return (
      `left:calc(${CELL_W} * ${c} + ${c * GAP}px); top:calc(${CELL_H} * ${r} + ${r * GAP}px);` +
      `width:${CELL_W}; height:${CELL_H};`
    );
  }

  let done = false;
  function checkCollisions(): void {
    for (const ch of chasers) {
      if (ch.frozen > 0 || ch.r !== player.r || ch.c !== player.c) continue;
      if (byteFreeze) {
        byteFreeze = false;
        ch.frozen = 2.5;
        flash('BYTE PROTOCOL — ICE FROZEN');
        continue;
      }
      done = true;
      fail();
      return;
    }
  }

  function tryMove(dr: number, dc: number): void {
    if (!running || done || activeGate !== null) return;
    const nr = player.r + dr;
    const nc = player.c + dc;
    if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS || grid[nr][nc] === 1) return;
    const gi = gates.findIndex((g) => !g.open && g.r === nr && g.c === nc);
    if (gi !== -1) {
      activeGate = gi;
      gates[gi].progress = 0;
      return;
    }
    player = { r: nr, c: nc };
    checkCollisions();
    if (!done && player.r === exit.r && player.c === exit.c) {
      done = true;
      win();
    }
  }

  function gateInput(arrow: string): void {
    if (activeGate === null) return;
    const g = gates[activeGate];
    if (g.seq[g.progress] === arrow) {
      g.progress++;
      if (g.progress >= g.seq.length) {
        g.open = true;
        activeGate = null;
        flash('GATE BRIDGED');
      }
    } else {
      g.progress = 0;
    }
  }

  function stepChasers(): void {
    const dist = bfs(grid, player.r, player.c);
    for (const ch of chasers) {
      if (ch.frozen > 0) continue;
      let bestD = dist[ch.r][ch.c];
      const options: [number, number][] = [];
      for (const [dr, dc] of DIRS4) {
        const nr = ch.r + dr;
        const nc = ch.c + dc;
        if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS || grid[nr][nc] === 1) continue;
        const d = dist[nr][nc];
        if (d === -1) continue;
        if (d < bestD) {
          bestD = d;
          options.length = 0;
          options.push([nr, nc]);
        } else if (d === bestD && options.length) {
          options.push([nr, nc]);
        }
      }
      if (options.length) {
        const [nr, nc] = options[Math.floor(Math.random() * options.length)];
        ch.r = nr;
        ch.c = nc;
      }
    }
    checkCollisions();
  }

  // --- INPUT: keyboard ---
  const keysDown = new Set<string>();
  let moveCooldown = 0;
  const MOVE_INTERVAL = 0.13;

  function dirFromKey(code: string): [number, number, string] | null {
    switch (code) {
      case 'ArrowUp':
      case 'KeyW':
        return [-1, 0, '↑'];
      case 'ArrowDown':
      case 'KeyS':
        return [1, 0, '↓'];
      case 'ArrowLeft':
      case 'KeyA':
        return [0, -1, '←'];
      case 'ArrowRight':
      case 'KeyD':
        return [0, 1, '→'];
    }
    return null;
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (!running || done || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
    const d = dirFromKey(e.code);
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    if (activeGate !== null) {
      if (!e.repeat) gateInput(d[2]);
      return;
    }
    keysDown.add(e.code);
    if (!e.repeat) {
      tryMove(d[0], d[1]);
      moveCooldown = MOVE_INTERVAL;
    }
  }
  function onKeyUp(e: KeyboardEvent): void {
    keysDown.delete(e.code);
  }

  /* --- INPUT: swipe on the maze ---
     Two things made this finicky on a phone:

     1. It read `e.touches[0]` unconditionally. `touches` is every active
        finger on the screen, not "the finger that started this gesture" — so
        the moment a second finger landed (holding the D-pad, resting a thumb,
        a stray palm) `touches[0]` could become a DIFFERENT finger and dx/dy
        was suddenly measured between two unrelated points. That produced a
        huge delta and an instant jump in whatever direction the gap happened
        to point, which is the packet teleporting for no reason.

     2. There was no rate limit. The keyboard path steps at MOVE_INTERVAL, but
        a swipe re-anchored on every threshold crossing and moved again
        immediately — one fast flick walked the packet several cells before
        you could react, usually into a chaser.

     The gesture now locks onto one touch identifier for its whole life and
     shares the keyboard's step cooldown, so a drag runs at a readable pace. */
  let gridEl: HTMLDivElement;
  let touchId: number | null = null;
  let touchX = 0;
  let touchY = 0;
  const SWIPE_THRESHOLD = 24;

  function onTouchStart(e: TouchEvent): void {
    if (touchId !== null) return; // a gesture already owns the board
    const t = e.changedTouches[0];
    if (!t) return;
    touchId = t.identifier;
    touchX = t.clientX;
    touchY = t.clientY;
  }

  function activeTouch(list: TouchList): Touch | null {
    if (touchId === null) return null;
    for (let i = 0; i < list.length; i++) {
      if (list[i].identifier === touchId) return list[i];
    }
    return null;
  }

  function onTouchEnd(e: TouchEvent): void {
    if (activeTouch(e.changedTouches)) touchId = null;
  }

  function onTouchMove(e: TouchEvent): void {
    e.preventDefault();
    const t = activeTouch(e.touches);
    if (!t) return;

    const dx = t.clientX - touchX;
    const dy = t.clientY - touchY;
    if (Math.abs(dx) < SWIPE_THRESHOLD && Math.abs(dy) < SWIPE_THRESHOLD) return;
    // Re-anchor even when the step is rate-limited below, or the pending delta
    // keeps re-firing the same direction the instant the cooldown lapses.
    touchX = t.clientX;
    touchY = t.clientY;
    if (moveCooldown > 0) return;
    moveCooldown = MOVE_INTERVAL;

    if (Math.abs(dx) > Math.abs(dy)) {
      if (activeGate !== null) gateInput(dx > 0 ? '→' : '←');
      else tryMove(0, Math.sign(dx));
    } else {
      if (activeGate !== null) gateInput(dy > 0 ? '↓' : '↑');
      else tryMove(Math.sign(dy), 0);
    }
  }

  // --- INPUT: hold-to-run D-pad (touch devices) ---
  const isTouch =
    typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
  let padRepeat: ReturnType<typeof setInterval> | null = null;

  function padPress(e: PointerEvent, dr: number, dc: number, arrow: string): void {
    /* Capture the pointer so a finger that rolls a few pixels off a 52px
       button keeps running. Without it `pointerleave` fired on the smallest
       drift and the packet stopped dead mid-corridor — the single most
       common "the D-pad didn't respond" on a phone. Capture also means
       `pointerup` still lands on this button wherever the finger lifts. */
    (e.currentTarget as HTMLElement)?.setPointerCapture?.(e.pointerId);
    if (activeGate !== null) {
      gateInput(arrow);
      return;
    }
    tryMove(dr, dc);
    if (padRepeat) clearInterval(padRepeat);
    padRepeat = setInterval(() => {
      if (activeGate !== null) return;
      tryMove(dr, dc);
    }, 160);
  }
  function padRelease(): void {
    if (padRepeat) {
      clearInterval(padRepeat);
      padRepeat = null;
    }
  }

  onMount(() => {
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    gridEl?.addEventListener('touchstart', onTouchStart, { passive: true });
    gridEl?.addEventListener('touchmove', onTouchMove, { passive: false });
    // End/cancel release the gesture lock. Bound on window, not the grid: a
    // finger that lifts after drifting off the board still ends its gesture,
    // and without this the lock would strand and the board go dead to touch.
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });

    let last = performance.now();
    let chaserClock = 0;
    let raf = requestAnimationFrame(function loop(now: number) {
      raf = requestAnimationFrame(loop);
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      if (!running || done) return;

      moveCooldown -= dt;
      if (moveCooldown <= 0 && activeGate === null && keysDown.size) {
        const codes = [...keysDown];
        const d = dirFromKey(codes[codes.length - 1]);
        if (d) {
          tryMove(d[0], d[1]);
          moveCooldown = MOVE_INTERVAL;
        }
      }

      for (const ch of chasers) if (ch.frozen > 0) ch.frozen -= dt;
      chaserClock += dt;
      if (chaserClock >= chaserInterval && chasers.length) {
        chaserClock = 0;
        stepChasers();
      }
    });

    return () => {
      cancelAnimationFrame(raf);
      padRelease();
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      gridEl?.removeEventListener('touchstart', onTouchStart);
      gridEl?.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
    };
  });
</script>

<div class="gr-wrap">
  <div class="gr-grid" bind:this={gridEl} style={`grid-template-columns: repeat(${COLS}, 1fr);`}>
    {#each grid as row, r (r)}
      {#each row as cell, c (c)}
        <div
          class="cell"
          class:wall={cell === 1}
          class:exit={r === exit.r && c === exit.c}
          class:fogged={!visibleCell(r, c)}
        >
          {#if gateAt(r, c) && !gateAt(r, c)!.open}<span class="gate">🔒</span>{/if}
        </div>
      {/each}
    {/each}
    <!-- Sprite layer, inset to the grid's CONTENT box so cell maths line up -->
    <div class="gr-sprites" aria-hidden="true">
      {#each trail as [tr, tc], i (i)}
        <div
          class="crumb"
          style={`${posStyle(tr, tc)} animation-delay:${i * 110}ms; opacity:${0.85 - i * 0.13};`}
        ></div>
      {/each}
      <div class="packet" style={posStyle(player.r, player.c)}></div>
      {#each chasers as ch (ch.id)}
        <div class="chaser" class:frozen={ch.frozen > 0} style={posStyle(ch.r, ch.c)}></div>
      {/each}
    </div>

    {#if activeGate !== null}
      <div class="gate-panel">
        <div class="gp-title">REPEAT THE ARROWS</div>
        <div class="gp-seq">
          {#each gates[activeGate].seq as a, i (i)}
            <span
              class="gp-arrow"
              class:done={i < gates[activeGate].progress}
              class:next={i === gates[activeGate].progress}>{a}</span
            >
          {/each}
        </div>
        <div class="gp-pads">
          {#each ARROWS as a, i (a)}
            <button aria-label={ARROW_NAMES[i]} onclick={() => gateInput(a)}>{a}</button>
          {/each}
        </div>
        <button class="gp-back" onclick={() => (activeGate = null)}>STEP BACK</button>
      </div>
    {/if}
  </div>

  {#if isTouch}
    <div class="dpad">
      <!-- No `onpointerleave` release: padPress captures the pointer, so a
           finger rolling off the button no longer cancels the run. -->
      <button
        class="dp up"
        aria-label="Move up"
        onpointerdown={(e) => padPress(e, -1, 0, '↑')}
        onpointerup={padRelease}
        onpointercancel={padRelease}>▲</button
      >
      <button
        class="dp left"
        aria-label="Move left"
        onpointerdown={(e) => padPress(e, 0, -1, '←')}
        onpointerup={padRelease}
        onpointercancel={padRelease}>◀</button
      >
      <button
        class="dp right"
        aria-label="Move right"
        onpointerdown={(e) => padPress(e, 0, 1, '→')}
        onpointerup={padRelease}
        onpointercancel={padRelease}>▶</button
      >
      <button
        class="dp down"
        aria-label="Move down"
        onpointerdown={(e) => padPress(e, 1, 0, '↓')}
        onpointerup={padRelease}
        onpointercancel={padRelease}>▼</button
      >
    </div>
  {/if}
</div>

<style>
  .gr-wrap {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .gr-grid {
    position: relative;
    display: grid;
    gap: 2px;
    aspect-ratio: 13 / 9;
    background: rgba(0, 0, 0, 0.5);
    border-radius: 8px;
    padding: 3px;
    touch-action: none;
    /* The board must never lose height to the pad. Stacked, a short viewport
       shrank the 13x9 maze until cells were a few pixels across and the packet
       was indistinguishable from a chaser. */
    min-width: 0;
  }

  /* Landscape phones: the board and the pad compete for the same scarce
     vertical space when stacked, and both lose. Side by side, the maze gets
     the full panel height and the pad sits under the thumb already holding
     the device. Mirrors the same breakpoint .b-rules-card uses in
     BreachOverlay so the whole breach UI changes shape at one width. */
  @media (max-height: 560px) and (orientation: landscape) {
    .gr-wrap {
      flex-direction: row;
      align-items: center;
      gap: 0.75rem;
    }
    .gr-grid {
      flex: 1 1 auto;
      height: 100%;
      max-height: 62vh;
      /* Height-driven here, so let the aspect ratio derive the width. */
      width: auto;
    }
    .dpad {
      flex: 0 0 auto;
      margin-top: 0;
    }
  }
  .cell {
    position: relative;
    border-radius: 2px;
    background: rgba(28, 44, 66, 0.55);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: opacity 0.15s;
  }
  .cell.wall {
    background: color-mix(in srgb, var(--bcolor) 16%, rgba(10, 16, 26, 0.95));
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--bcolor) 25%, transparent);
  }
  .cell.exit {
    background: rgba(77, 255, 136, 0.35);
    box-shadow: 0 0 10px rgba(77, 255, 136, 0.8);
    animation: exit-pulse 1.2s ease-in-out infinite;
  }
  @keyframes exit-pulse {
    50% {
      box-shadow: 0 0 16px rgba(77, 255, 136, 1);
    }
  }
  .cell.fogged {
    opacity: 0.07;
  }
  .gate {
    font-size: 0.8rem;
    filter: drop-shadow(0 0 4px #ffaa00);
  }

  /* Sprite layer sits exactly over the cell area (the grid's content box), so
     `posStyle`'s percentages resolve against the same box the cells do. */
  .gr-sprites {
    position: absolute;
    inset: 3px; /* must match .gr-grid `padding` */
    pointer-events: none;
    z-index: 1;
  }

  /* Coaching breadcrumbs — a chevron of light running toward the exit. They
     ripple outward in sequence so the eye reads a direction, not a set of
     dots. Behind the packet and the chasers in z-order; purely decorative. */
  .crumb {
    position: absolute;
    z-index: 1;
    pointer-events: none;
    border-radius: 50%;
    transform: scale(0.3);
    background: #fff;
    box-shadow: 0 0 8px rgba(255, 255, 255, 0.9);
    animation: crumb-flow 1.1s ease-in-out infinite;
  }
  @keyframes crumb-flow {
    0%,
    100% {
      transform: scale(0.24);
    }
    50% {
      transform: scale(0.42);
    }
  }

  .packet {
    position: absolute;
    border-radius: 3px;
    background: var(--bcolor);
    box-shadow: 0 0 12px var(--bcolor);
    transform: scale(0.62);
    transition:
      left 0.09s linear,
      top 0.09s linear;
    z-index: 2;
  }
  .chaser {
    position: absolute;
    background: #ff3d3d;
    box-shadow: 0 0 12px #ff3d3d;
    transform: scale(0.55) rotate(45deg);
    border-radius: 2px;
    transition:
      left 0.2s linear,
      top 0.2s linear;
    z-index: 2;
  }
  .chaser.frozen {
    background: #7ad7ff;
    box-shadow: 0 0 12px #7ad7ff;
    opacity: 0.7;
  }

  /* Overlays the board, which on a portrait phone is only ~250px tall. Title +
     sequence + four pads + STEP BACK does not fit that at fixed sizes, so
     everything here shrinks against the available height rather than
     overflowing the rounded panel and clipping the STEP BACK button. */
  .gate-panel {
    position: absolute;
    inset: 0;
    z-index: 4;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    padding: 3px;
    background: rgba(4, 8, 14, 0.9);
    border-radius: 8px;
    overflow: auto;
    touch-action: pan-y;
  }
  .gp-title {
    font-family: var(--font-mono);
    font-size: 11px;
    line-height: 1.1;
    letter-spacing: 0.08em;
    color: #ffaa00;
  }
  .gp-seq {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.35rem;
  }
  .gp-arrow {
    /* The sequence is read, not tapped, so it yields space to the pads first. */
    font-size: clamp(0.95rem, 4.2vh, 1.4rem);
    width: clamp(1.5rem, 6vh, 2.2rem);
    height: clamp(1.5rem, 6vh, 2.2rem);
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    border: 1px solid rgba(255, 170, 0, 0.5);
    border-radius: 6px;
    color: rgba(255, 255, 255, 0.55);
  }
  .gp-arrow.done {
    color: #4dff88;
    border-color: #4dff88;
    background: rgba(77, 255, 136, 0.12);
  }
  .gp-arrow.next {
    color: #ffd75e;
    border-color: #ffd75e;
    animation: blink 0.8s steps(2) infinite;
  }
  @keyframes blink {
    50% {
      opacity: 0.45;
    }
  }
  .gp-pads {
    display: flex;
    gap: 4px;
  }
  /* These are the only tappable things on the panel, so they hold the 44px
     floor even when everything around them has shrunk. */
  .gp-pads button {
    font-size: 1.25rem;
    width: clamp(var(--tap), 9vh, 3.4rem);
    height: clamp(var(--tap), 9vh, 3.4rem);
    flex: none;
    border-radius: 10px;
    border: 1px solid rgba(255, 255, 255, 0.3);
    background: rgba(255, 255, 255, 0.09);
    color: #fff;
    cursor: pointer;
    touch-action: manipulation;
  }
  .gp-pads button:active {
    background: rgba(255, 255, 255, 0.2);
    border-color: rgba(255, 255, 255, 0.55);
  }
  .gp-back {
    font-family: var(--font-mono);
    font-size: var(--fs-micro);
    min-height: var(--tap);
    padding: 0.3rem 0.9rem;
    background: none;
    border: 1px solid rgba(255, 255, 255, 0.2);
    border-radius: 6px;
    color: rgba(255, 255, 255, 0.6);
    cursor: pointer;
    touch-action: manipulation;
  }

  /* Hold-to-run D-pad (touch only).
     This is a timed chase game where a mistimed step is usually the breach, so
     the pad is sized for a thumb in a hurry rather than for tidiness: square
     keys well above the 44px comfortable floor, and a real gap between them so
     the miss lands on nothing instead of on the opposite direction. */
  .dpad {
    display: grid;
    grid-template-areas: '. up .' 'left . right' '. down .';
    gap: 0.4rem;
    justify-content: center;
    /* Breathing room from the board so a thumb resting between steps does not
       cover the row the packet is about to enter. */
    margin-top: 0.2rem;
    touch-action: none;
  }
  .dp {
    width: 3.6rem;
    height: 3.6rem;
    min-width: var(--tap);
    min-height: var(--tap);
    font-size: 1.25rem;
    border-radius: 12px;
    border: 1px solid color-mix(in srgb, var(--bcolor) 55%, transparent);
    background: color-mix(in srgb, var(--bcolor) 14%, rgba(8, 14, 22, 0.9));
    color: #fff;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }
  .dp:active {
    background: color-mix(in srgb, var(--bcolor) 40%, rgba(8, 14, 22, 0.9));
    /* Held, not tapped — the press state has to be obvious while the finger is
       still down and hiding the key it is on. */
    border-color: var(--bcolor);
    box-shadow: 0 0 12px color-mix(in srgb, var(--bcolor) 55%, transparent);
  }
  .dp.up {
    grid-area: up;
  }
  .dp.down {
    grid-area: down;
  }
  .dp.left {
    grid-area: left;
  }
  .dp.right {
    grid-area: right;
  }

  @media (prefers-reduced-motion: reduce) {
    .cell.exit,
    .gp-arrow.next,
    .crumb {
      animation: none;
    }
  }
</style>
