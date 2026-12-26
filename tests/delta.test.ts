import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { Scene } from 'three';
import { randomStream } from './balance/pilot.ts';
import { installOfflineModules } from './balance/headless.ts';
import { decodeSnapshot, encodeSnapshot, type HostSnapshot } from '../src/core/net/snapshot.ts';
import { makeDeltaBase, encodeDelta, decodeDelta, deltaBaseSeq } from '../src/core/net/delta.ts';
import { EffectReader, EffectWriter, type EnemyEffects } from '../src/core/net/enemyEffects.ts';

// GEO_DELTA_BENCH=1 node --import tsx --test tests/delta.test.ts
// Exercise live 60 Hz ECS motion and combat, sampled at the production 20 Hz.
// Match the browser stress test's seed layout or run with wave-speed enemies.
async function horde(fast: boolean, frames: number) {
  const hooks = installOfflineModules();
  Object.assign(globalThis, { $state: <T>(v: T) => v });
  const { EnemySystem } = await import('../src/systems/EnemySystem.ts');
  const { world } = await import('../src/core/world.ts');
  const { uiState } = await import('../src/core/UIState.svelte.ts');
  const { spawnEnemy, spawnXP, spawnPlayer, spawnEnemyProjectile } =
    await import('../src/core/factories.ts');
  const { applyLoadout } = await import('../src/core/loadout.ts');
  const { captureArena, resetArenaNetwork } = await import('../src/core/net/arena.ts');
  const { capturePlayers } = await import('../src/core/net/players.ts');
  const { prepareCombatFrame } = await import('../src/systems/CombatPlayers.ts');
  const { refreshPartyDifficulty } = await import('../src/core/difficulty.ts');
  const { AimSystem } = await import('../src/systems/AimSystem.ts');
  const { EnemyAbilitySystem } = await import('../src/systems/EnemyAbilitySystem.ts');
  const { WeaponSystem } = await import('../src/systems/WeaponSystem.ts');
  const { TimelineSpawnerSystem, resumeTimeline } =
    await import('../src/systems/TimelineSpawner.ts');
  const { PhysicsSystem } = await import('../src/systems/PhysicsSystem.ts');
  const { CollisionSystem } = await import('../src/systems/CollisionSystem.ts');
  const { LifecycleSystem } = await import('../src/systems/LifecycleSystem.ts');
  const { LootSystem } = await import('../src/systems/LootSystem.ts');
  const { resetGameTime, ChestSystem } = await import('../src/systems/ChestSystem.ts');
  const { FinaleBossSystem, resetFinaleBoss } = await import('../src/systems/FinaleBoss.ts');
  hooks.deregister();
  Reflect.deleteProperty(globalThis, '$state');
  const scene = new Scene(),
    original = Math.random;
  const timing = 1 / 60;
  Math.random = randomStream(53);
  const output: {
    raw: ArrayBuffer;
    full: ArrayBuffer;
    enemies: number;
    xp: number;
    ids: number[];
    base?: HostSnapshot;
  }[] = [];
  try {
    Object.assign(uiState, {
      isHost: true,
      isMultiplayer: true,
      gameState: 'PLAYING',
      corruption: 0,
      selectedCharacter: 'cypher',
      permanentUpgrades: {},
      showProtocolChoice: false,
      showUpgrade: false,
      showChestCeremony: false,
      gameTime: 480.02,
    });
    resetArenaNetwork();
    resumeTimeline(480.02);
    resetGameTime(480.02);
    const players = Array.from({ length: 4 }, (_, i) => {
      const p = spawnPlayer(scene, i === 0, 'pilot-' + i);
      p.character = 'cypher';
      p.invulnTimer = 45;
      p.xpMax = 800000;
      applyLoadout(p, {
        weapons: [
          { weaponId: 'pulse_repeater', level: 8 },
          { weaponId: 'smart_rail_needles', level: 8 },
          { weaponId: 'drone_halo', level: 5 },
        ],
        passives: [],
        protocol: 'overclock_loop',
        ranks: {},
        exploits: [],
      });
      return p;
    });
    refreshPartyDifficulty();
    const types = ['virus', 'glitch', 'spitter', 'firewall', 'stalker'] as const;
    for (let i = 0; i < 2350; i++) {
      const theta = i * 2.39996,
        rad = 15 + (21 * (i % 41)) / 41;
      spawnEnemy(
        scene,
        rad * Math.cos(theta),
        rad * Math.sin(theta),
        types[i % types.length],
        4,
        fast ? 1.25 : 0.12,
        false,
        1.6,
      );
    }
    for (let i = 0; i < 410; i++) {
      const theta = i * 2.4;
      spawnXP(scene, Math.cos(theta) * 24, Math.sin(theta) * 24, 1);
    }
    for (let i = 0; i < 48; i++) {
      const theta = (i * Math.PI) / 24;
      spawnEnemyProjectile(
        scene,
        Math.cos(theta) * 11,
        Math.sin(theta) * 11,
        -Math.cos(theta) * 2,
        -Math.sin(theta) * 2,
        7,
        0xff44aa,
      );
    }
    for (let step = 1; step <= frames * 3; step++) {
      const t = timing * step;
      for (const [i, p] of players.entries()) {
        const a = t * 0.5 + (i * Math.PI) / 2;
        p.position.set(11 * Math.cos(a), 0.5, 11 * Math.sin(a));
        p.velocity.set(-5.5 * Math.sin(a), 0, 5.5 * Math.cos(a));
        if (i) (p.aimTarget ??= p.position.clone()).set(28 * Math.cos(a), 0.5, 28 * Math.sin(a));
      }
      AimSystem();
      prepareCombatFrame();
      refreshPartyDifficulty();
      EnemySystem(timing, scene);
      EnemyAbilitySystem(timing, scene);
      TimelineSpawnerSystem(timing, scene);
      WeaponSystem(timing, scene);
      PhysicsSystem(timing);
      CollisionSystem(scene, timing);
      LifecycleSystem(timing);
      LootSystem(timing, scene);
      ChestSystem(timing, scene);
      FinaleBossSystem(timing, scene);
      if (step % 3) continue;
      const seq = step / 3;
      const state = captureArena(seq, 1, capturePlayers(false), false);
      const full = captureArena(seq, 1, capturePlayers(true), true);
      output.push({
        raw: encodeSnapshot(state),
        full: encodeSnapshot(full),
        base: (seq - 1) % 10 === 0 || (seq - 1) % 19 === 0 ? full : undefined,
        enemies: state.enemies.length,
        xp: state.xp.length,
        ids: state.enemies.map((e) => e.i),
      });
    }
  } finally {
    Math.random = original;
    resetFinaleBoss(scene);
    for (const e of [...world.with('position')]) {
      e.transform?.removeFromParent();
      world.remove(e);
    }
    resetArenaNetwork();
  }
  return output;
}

const mean = (v: number[]) => Math.round(v.reduce((n, k) => n + k, 0) / v.length);
const percentile = (v: number[], q: number) =>
  +v.sort((a, b) => a - b)[Math.floor(q * v.length)].toFixed(3);

test('live horde snapshots stay independently recoverable with a 0.5–1 s baseline', async () => {
  const benchmark = process.env.GEO_DELTA_BENCH === '1';
  for (const fast of benchmark ? [false, true] : [true]) {
    const frames = await horde(fast, benchmark ? 100 : 24);
    const checkpoint = frames[0].base!;
    assert.equal(checkpoint.players.length, 4);
    assert.ok(
      checkpoint.players.every(
        (p) => p.build && Array.isArray(p.chain) && typeof p.guard === 'number',
      ),
    );
    assert.ok(checkpoint.enemies.every((e) => e.v?.length === 2));
    const startIds = new Set(frames[0].ids);
    const latest = frames.at(-1)!;
    const fresh = latest.ids.filter((id) => !startIds.has(id)).length;
    const lost = frames[0].enemies - latest.enemies + fresh;
    assert.ok(frames.every((f) => f.enemies >= 2000));
    assert.ok(fresh > 0 && lost > 0, 'expected real spawn and death churn');
    if (benchmark) {
      // A stateless, per-packet compressor is a useful comparison because
      // it needs no acknowledgement or history, even on unordered channels.
      const cost: number[] = [];
      const compressed = frames.map(({ raw }) => {
        const at = performance.now();
        const size = deflateRawSync(new Uint8Array(raw), { level: 1 }).byteLength;
        cost.push(performance.now() - at);
        return size;
      });
      console.log({ fast, deflateBytes: mean(compressed), deflateMs: percentile(cost, 0.5) });
    }
    for (const kind of benchmark ? (['raw', 'full'] as const) : (['full'] as const))
      for (const length of benchmark && kind === 'full' ? [10, 19, 20] : [10, 20]) {
        const samples: number[] = [],
          raw: number[] = [],
          enc: number[] = [],
          dec: number[] = [],
          prep: number[] = [];
        let sent = 0,
          ordinary = 0;
        for (let i = 0; i < frames.length; i += length) {
          const keyframe = frames[i][kind];
          const hostState = kind === 'full' ? frames[i].base : decodeSnapshot(keyframe)!;
          const remoteState = decodeSnapshot(keyframe)!;
          const t = performance.now();
          const base = makeDeltaBase(i + 1, keyframe, hostState)!;
          prep.push(performance.now() - t);
          assert.ok(base);
          const receiver = makeDeltaBase(i + 1, wrap(keyframe), remoteState)!;
          if (i === 0) assert.deepEqual(makeDeltaBase(i + 1, keyframe), base);
          assert.deepEqual(base.data, receiver.data);
          assert.equal(base.sum, receiver.sum);
          assert.deepEqual(encodeSnapshot(hostState!), keyframe);
          sent += keyframe.byteLength;
          ordinary += keyframe.byteLength;
          for (let j = i + 1; j < Math.min(i + length, frames.length); j++) {
            const frame = frames[j].raw;
            const start = performance.now();
            const packet = encodeDelta(base, frame)!;
            enc.push(performance.now() - start);
            assert.ok(packet);
            const t = performance.now();
            const decoded = decodeDelta(receiver, packet);
            dec.push(performance.now() - t);
            assert.deepEqual(decoded, frame);
            samples.push(packet.byteLength);
            raw.push(frame.byteLength);
            sent += packet.byteLength;
            ordinary += frame.byteLength;
          }
        }
        assert.ok(sent < ordinary * 0.85);
        if (benchmark)
          console.log({
            fast,
            kind,
            length,
            fresh,
            lost,
            enemies: latest.enemies,
            xp: latest.xp,
            raw: mean(raw),
            delta: mean(samples),
            max: Math.max(...samples),
            single: samples.filter((b) => b <= 14 * 1024).length + '/' + samples.length,
            withKeyframe: Math.round(sent / frames.length),
            savings: Math.round((1 - sent / ordinary) * 100),
            prep: percentile(prep, 0.5),
            encode: [percentile(enc, 0.5), percentile(enc, 0.95)],
            decode: [percentile(dec, 0.5), percentile(dec, 0.95)],
          });
      }
  }
});

function sample(n = 128): HostSnapshot {
  return {
    seq: 1,
    epoch: 2,
    gameTime: 20,
    players: [
      {
        c: 'host',
        n: 'Pilot Ω',
        ch: 'cypher',
        p: [1, 2],
        v: [0, 0],
        f: 1,
        h: 85,
        m: 100,
        l: 15,
        s: 322,
        k: 30,
        d: 0,
        r: 0,
        x: 2,
        xm: 100,
        dv: 0,
      },
    ],
    boss: null,
    bossHealth: { active: false, current: 0, max: 1 },
    chests: [],
    pickups: [],
    ep: [],
    enemies: Array.from({ length: n }, (_, i) => ({
      i: i + 1,
      t: i % 2 === 0 ? 'glitch' : 'virus',
      h: 10,
      m: 10,
      sp: 2.1,
      a: (i % 3000) / 1000,
      f: 0,
      fl: 0,
      s: 0,
      p: [(i % 70) - 30, (i % 65) - 30],
    })),
    xp: Array.from({ length: n }, (_, i) => ({
      i: i + 20000,
      p: [(i % 65) - 30, (i % 70) - 30],
      v: 1,
    })),
  };
}
function wrap(bytes: ArrayBuffer) {
  return Buffer.concat([Buffer.alloc(7), Buffer.from(bytes), Buffer.alloc(9)]).subarray(7, -9);
}

test('one acknowledged frame decodes reordered snapshots with arbitrary gaps and row churn', () => {
  const state = sample();
  const frame = encodeSnapshot(state);
  const sender = makeDeltaBase(state.seq, frame)!;
  const receiver = makeDeltaBase(state.seq, wrap(frame))!;
  assert.equal(deltaBaseSeq(frame), null);
  assert.equal(makeDeltaBase(2, frame), null);
  const rows = [2, 5, 6, 9, 10].map((seq) => {
    const next = structuredClone(state);
    next.seq = seq;
    next.gameTime += seq * 0.05;
    next.extra = { mode: 'changing', seq };
    next.enemies.splice(3, seq);
    next.xp.splice(7, seq * 3);
    for (let i = 0; i < seq; i++) next.enemies.push({ ...state.enemies[i], i: 80000 + i });
    for (const [i, e] of next.enemies.entries()) {
      const scale = [0, 0.07, 1.27, 1.28, 20.47, 20.48, -0.08, -1.28, -20.48, -21][i % 10];
      e.p = [e.p[0] + scale, e.p[1] - scale];
      e.a = i % 3 === 0 ? Math.PI : e.a! + seq / 10000;
      if (i % 17 === 0) e.h = 3.125;
      if (i % 19 === 1) e.stun = 0.25;
      if (i % 23 === 2) e.fl = 1;
    }
    for (const x of next.xp) if (x.i % 5 === 0) x.v = 1.5;
    next.ep = [{ i: 501, p: [1, 3], v: [1, 0], k: 0xffffff, damage: 11, age: 1.5 }];
    const raw = encodeSnapshot(next),
      packet = encodeDelta(sender, wrap(raw));
    assert.ok(packet && packet.byteLength < raw.byteLength);
    assert.equal(deltaBaseSeq(wrap(packet)), 1);
    return { packet, raw };
  });
  for (const i of [4, 1, 0, 4, 2]) {
    const { packet, raw } = rows[i];
    assert.deepEqual(decodeDelta(receiver, wrap(packet)), raw);
  }
  assert.deepEqual(encodeSnapshot(state), frame);
});

test('fresh, expired and reordered marks are independent of every intervening delta', () => {
  function marked(seq: number) {
    const state = sample(2650);
    state.seq = seq;
    if (seq > 1) state.enemies.splice(0, seq);
    if (seq === 10) return state;
    const effects = new EffectWriter();
    for (const [index, row] of state.enemies.entries()) {
      if (seq === 7 && row.i % 113 !== 0) continue;
      effects.add(
        index,
        {
          chill: 0.86,
          leakMark: {
            kind: 'heap_overflow',
            owner: seq === 7 ? 'left' : 'host',
            radius: 2,
            damage: seq === 7 ? row.i : 15,
          },
          iceMark:
            seq === 3 && index === 3
              ? undefined
              : { kind: 'shatter', owner: 'host', radius: 5, damage: 12 },
        },
        state.players,
      );
    }
    state.enemyEffects = effects.data;
    return state;
  }
  const frame = marked(1),
    raw = encodeSnapshot(frame);
  const sender = makeDeltaBase(frame.seq, raw, frame)!;
  const receiver = makeDeltaBase(frame.seq, wrap(raw), decodeSnapshot(raw)!)!;
  for (const seq of [10, 7, 2, 3, 10, 7]) {
    const state = marked(seq);
    const wire = encodeSnapshot(state);
    const packet = encodeDelta(sender, wire);
    assert.ok(packet && packet.byteLength < wire.byteLength);
    // A single changed mark must not turn thousands of identical subsequent
    // marks into a literal copy of an otherwise static checkpoint.
    if (seq === 3) assert.ok(packet.byteLength < 1000, `one mark cost ${packet.byteLength} bytes`);
    const restored = decodeDelta(receiver, wrap(packet));
    assert.deepEqual(restored, wire);
    const snap = decodeSnapshot(restored!)!;
    if (seq === 10) {
      assert.equal(snap.enemyEffects, undefined);
      continue;
    }
    const effects = new EffectReader(snap.enemyEffects!, snap.players, snap.enemies.length);
    for (const [index, row] of snap.enemies.entries()) {
      const target: EnemyEffects = {};
      const present = effects.apply(index, target);
      assert.equal(present, seq !== 7 || row.i % 113 === 0);
      if (!present) continue;
      assert.equal(target.iceMark?.owner, seq === 3 && index === 3 ? undefined : 'host');
      assert.equal(target.leakMark?.owner, seq === 7 ? '#retired' : 'host');
      assert.equal(target.leakMark?.damage, seq === 7 ? row.i : 15);
    }
  }
});

test('missing, mismatched, malformed and non-beneficial deltas are safely discarded', () => {
  const state = sample(64),
    frame = encodeSnapshot(state),
    base = makeDeltaBase(1, frame)!;
  assert.equal(makeDeltaBase(1, frame.slice(0, -1)), null);
  assert.equal(encodeDelta(base, frame.slice(0, -1)), null);
  const changed = structuredClone(state);
  changed.seq = 2;
  changed.enemies[5].p = [-12, 21];
  const packet = encodeDelta(base, encodeSnapshot(changed))!;
  assert.ok(packet);
  assert.equal(encodeDelta(base, encodeSnapshot({ ...changed, enemies: [], xp: [] })), null);
  changed.enemies.reverse();
  assert.equal(encodeDelta(base, encodeSnapshot(changed)), null);
  const wrong = sample(64);
  wrong.epoch = 99;
  assert.equal(decodeDelta(makeDeltaBase(1, encodeSnapshot(wrong))!, packet), null);
  for (let i = 0; i < packet.byteLength; i++)
    assert.equal(decodeDelta(base, packet.slice(0, i)), null);
  for (let i = 0; i < packet.byteLength; i++) {
    const bytes = new Uint8Array(packet.slice(0));
    bytes[i] ^= 128;
    const decoded = decodeDelta(base, bytes);
    if (decoded) assert.deepEqual(decoded, decodeDelta(base, packet));
  }
  const oversized = packet.slice(0);
  new DataView(oversized).setUint32(12, 0xffffffff);
  assert.equal(decodeDelta(base, oversized), null);
  assert.equal(decodeDelta(base, new ArrayBuffer(523_456)), null);
  assert.equal(deltaBaseSeq(new Uint8Array(2)), null);
});

test('full checkpoint vectors, variable stat tags and hostile ability state round-trip exactly', () => {
  const state = sample(256);
  for (const [i, e] of state.enemies.entries()) {
    e.v = [i % 30, -i % 7];
    e.wp = 1.5;
    e.arc = 2.4;
    e.value = 14;
    e.size = 1.9;
    if (i % 11 === 0)
      Object.assign(e, {
        elite: true,
        mini: false,
        confused: 0.7,
        by: -1,
        ability: 0.08,
        stun: 0.15,
        contact: 0.4,
        lob: 0.13,
        tel: 0.2,
        shield: 4.25,
        absorb: 2.5,
        shieldTime: 20,
        spawn: 0.32,
        s: 45,
      });
  }
  const base = makeDeltaBase(state.seq, encodeSnapshot(state))!;
  state.seq++;
  for (const [i, e] of state.enemies.entries()) {
    if (i % 11) delete e.v;
    if (i % 7 === 0) e.ability = 0.04;
    if (i % 3 === 0) e.s = 9;
    if (i % 5 === 0) delete e.a;
  }
  const raw = encodeSnapshot(state);
  const delta = encodeDelta(base, raw)!;
  assert.ok(delta);
  assert.deepEqual(decodeDelta(base, delta), raw);
});

test('bounded row indexes, wide IDs and independent readers handle snapshots over 64 KiB', () => {
  const state = sample(8192);
  const other = sample(512);
  for (const [i, e] of state.enemies.entries()) e.i = 0xff00_0000 + i;
  for (const [i, x] of state.xp.entries()) x.i = 0xffff_e000 + i;
  const key = encodeSnapshot(state);
  assert.ok(key.byteLength > 65535);
  const a = makeDeltaBase(1, key, state)!;
  const b = makeDeltaBase(1, encodeSnapshot(other))!;
  assert.ok(a && b);
  state.seq++;
  other.seq++;
  state.enemies.splice(0, 92);
  state.xp.splice(9, 183);
  for (const [i, e] of state.enemies.entries()) {
    e.p = [(i % 120) - 60, 33];
    e.ability = 0.43;
    e.v = [2, -3];
    e.s = 66;
  }
  for (const e of other.enemies) {
    e.ability = 1.45;
    e.tel = 0.5;
    e.a = -3.14;
    e.s = 2;
  }
  const first = encodeSnapshot(state),
    second = encodeSnapshot(other);
  const da = encodeDelta(a, first),
    db = encodeDelta(b, second);
  assert.ok(da && db);
  assert.equal(decodeDelta(a, db), null);
  assert.deepEqual(decodeDelta(b, db), second);
  assert.deepEqual(decodeDelta(a, da), first);
  assert.deepEqual(encodeDelta(a, first), da);
  assert.deepEqual(decodeDelta(b, db), second);
});

test('inactive velocity on rounded timers and explicit false flags yields identical host and guest indexes', () => {
  const state = sample();
  for (const [i, e] of state.enemies.entries()) {
    e.v = [0.125, -0.127];
    e.mini = false;
    e.elite = false;
    if (i % 3 === 0) e.stun = 0.0002;
    if (i % 3 === 1) e.s = 4;
  }
  const full = encodeSnapshot(state);
  const host = makeDeltaBase(1, full, state)!;
  const guest = makeDeltaBase(1, wrap(full), decodeSnapshot(full)!)!;
  assert.deepEqual(host, guest);
  assert.equal(makeDeltaBase(2, full, state), null);
  const smaller = sample(12);
  assert.equal(makeDeltaBase(1, full, smaller), null);
  state.seq++;
  for (const e of state.enemies) {
    e.v = undefined;
    e.s = 0;
    e.stun = undefined;
  }
  const target = encodeSnapshot(state);
  const packet = encodeDelta(host, target)!;
  assert.ok(packet);
  assert.deepEqual(decodeDelta(guest, packet), target);
});
