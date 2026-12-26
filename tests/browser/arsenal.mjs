/** Exercise every authored weapon through the real render loop. Only the
 * leader equips the trial kits. Both peers must learn them from snapshots. */
import assert from 'node:assert/strict';
import { withGame, startParty } from './harness.mjs';

const kits = [
  [
    'pulse_repeater',
    'monowire_lash',
    'smart_rail_needles',
    'emp_pulse_node',
    'cryo_foam_disperser',
    'orbital_kill_ping',
  ],
  [
    'drone_halo',
    'photon_blades',
    'signal_hijacker',
    'overclock_engine',
    'memory_leak',
    'arc_splitter',
  ],
  ['void_mortar', 'gale_rotor', 'beam_lancer', 'shard_mines', 'echo_javelin', 'omega_pulse'],
  [
    'nanofiber_guillotine',
    'magnetic_railstorm',
    'blackout_field',
    'thermal_collapse',
    'swarm_intelligence',
    'saturation_strike',
  ],
  [
    'photon_curtain',
    'neural_cascade',
    'runaway_singularity',
    'tesla_matrix',
    'event_horizon',
    'cyclone_core',
  ],
  ['prism_array', 'fission_lattice', 'resonance_storm', 'heap_overflow'],
];

function monitor() {
  const scene = world.with('isLocalPlayer').first.transform.parent;
  const m = (window.arsenal = {
    layers: [],
    fields: [],
    calls: 0,
    peak: 0,
    bad: 0,
    armed: false,
    spent: 0,
    consumed: false,
    damage: false,
  });
  const layers = new Set(),
    fields = new Set();
  const frame = () => {
    const batch = scene.getObjectByName('arena-projectiles');
    let count = 0;
    for (const mesh of batch?.children ?? []) {
      if (!mesh.visible || !mesh.count) continue;
      layers.add(mesh.name);
      count += mesh.count;
      if (
        mesh.count > mesh.instanceMatrix.count ||
        !mesh.instanceMatrix.array.subarray(0, mesh.count * 16).every(Number.isFinite)
      )
        m.bad++;
    }
    const effects = scene.getObjectByName('combat-effects');
    for (const layer of effects?.children ?? [])
      if (layer.count && layer.visible) layers.add(layer.name);
    for (const f of __coop.fields.activeFields) {
      fields.add(f.kind);
      if (f.position.x === -33.25 && f.position.z === 27.5) {
        if (f.spent) {
          if (!m.consumed) m.spent++;
          m.consumed = true;
        } else {
          m.armed = true;
          m.consumed = false;
        }
      }
    }
    m.layers = [...layers];
    m.fields = [...fields];
    m.peak = Math.max(m.peak, count);
    if (!m.damage) {
      m.damage = [...document.querySelectorAll('.damage-number:not(.player)')].some(
        (el) => el.getClientRects().length && parseInt(el.textContent, 10) > 0,
      );
    }
    m.calls = Math.max(m.calls, __renderer.info.render.calls);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

function equip(kit) {
  const p = world.with('isLocalPlayer').first;
  const { loadout, weapons, factories } = __coop;
  loadout.applyLoadout(p, {
    ...loadout.getLoadout(p),
    weapons: kit.map((weaponId) => ({ weaponId, level: weapons[weaponId].maxLevel })),
  });
  for (const seat of world.with('isPlayer')) {
    seat.invulnTimer = 90;
    seat.xpMax = 800000;
  }
  const scene = p.transform.parent;
  // Leave a spread of durable targets in close, medium and long range.
  for (let i = 0; i < 52; i++) {
    const angle = i * 2.4,
      r = 3.1 + (i % 9) * 1.13;
    factories.spawnEnemy(
      scene,
      p.position.x + Math.cos(angle) * r,
      p.position.z + Math.sin(angle) * r,
      'glitch',
      25,
      0.07,
      false,
      1,
    );
  }
}
function synced(kit) {
  const pilot = [...world.with('isPlayer')].find((p) => p.playerName === 'Caster');
  return (
    pilot?.weaponSlots?.map((s) => s.weaponId).join() === kit.join() &&
    [...world.with('isWeapon')].filter((g) => g.ownerId === pilot.id).length === kit.length
  );
}
function report() {
  return {
    ...window.arsenal,
    transport: uiState.netTransport,
    invalid: __coop.net.netDebug.invalid,
    host: uiState.isHost,
  };
}
await withGame(async ({ open, shot }) => {
  const host = await open('Caster', { viewport: { width: 1280, height: 800 }, quality: 'high' });
  await host.getByRole('button', { name: /play with friends/i }).click();
  await host.getByRole('button', { name: /host a lobby/i }).click();
  const room = await host.locator('.lobby-code').innerText();
  const direct = await open('Wing', {
    room,
    initialise: () =>
      localStorage.setItem(
        'geofighters_settings',
        JSON.stringify({ qualityLevel: 'high', reduceFlashes: true }),
      ),
  });
  const relay = await open('Touch', { room, relay: true, touch: true, quality: 'low' });
  const peers = [direct, relay],
    pages = [host, ...peers];
  await startParty(host, peers);
  const ids = await host.evaluate(() => Object.keys(__coop.weapons));
  assert.deepEqual(kits.flat().sort(), ids.sort());
  await host.waitForFunction(() => uiState.netTransport === 'mixed');
  await Promise.all(pages.map((p) => p.evaluate(monitor)));
  for (const [i, kit] of kits.entries()) {
    await host.evaluate(equip, kit);
    await Promise.all(pages.map((p) => p.waitForFunction(synced, kit)));
    const start = await host.evaluate(() => uiState.gameTime);
    await host.waitForFunction((t) => uiState.gameTime >= t + 0.76, start);
    await Promise.all(pages.map((p, j) => shot(p, 'kit-' + i + '-' + j)));
  }
  assert.ok(
    await direct.evaluate(() => {
      const batch = world
        .with('isLocalPlayer')
        .first.transform.parent.getObjectByName('arena-projectiles');
      return (
        document.documentElement.hasAttribute('data-reduce-flashes') &&
        batch.children.some((m) => m.material.opacity <= 0.58) &&
        batch.children
          .filter((m) => m.name.endsWith('_bolt'))
          .every((m) => m.material.opacity === 1)
      );
    }),
  );
  const reports = await Promise.all(pages.map((p) => p.evaluate(report)));
  for (const r of reports) {
    console.log(r.transport, JSON.stringify(r));
    assert.ok(r.damage, 'No confirmed enemy damage visible on ' + r.transport);
    assert.ok(!r.bad && !r.invalid && r.peak > 10 && r.layers.length >= 19 && r.calls < 400);
    for (const kind of [
      'orbital_kill_ping',
      'saturation_strike',
      'thermal_collapse',
      'event_horizon',
      'fission_lattice',
    ])
      assert.ok(r.fields.includes(kind), 'missing ' + kind + ' on ' + r.transport);
    assert.ok(r.layers.includes('chain-lightning') && r.layers.includes('blast-waves'));
  }
  console.log(
    '✓ All 34 weapons equipped through the host, with finite effects over direct and relay paths',
  );
  await host.evaluate(() => {
    const owner = [...world.with('isPlayer')].find((p) => p.playerName === 'Wing');
    __coop.fields.placeField('orbital_kill_ping', -33.25, 27.5, 4.5, 80, owner.connectionId, 3.5);
  });
  await Promise.all(peers.map((p) => p.waitForFunction(() => window.arsenal.armed)));
  const start = await host.evaluate(() => uiState.gameTime);
  await host.close();
  await Promise.all(
    peers.map((p) =>
      p.waitForFunction((t) => !uiState.networkRecovery && uiState.gameTime > t + 4.3, start),
    ),
  );
  const after = await Promise.all(peers.map((p) => p.evaluate(report)));
  assert.equal(after.filter((r) => r.host).length, 1);
  assert.deepEqual(
    after.map((r) => r.spent),
    [1, 1],
  );
  assert.ok(after.every((r) => !r.invalid && !r.bad));
  console.log('✓ Both peers saw one detonation after the host left with a strike pending');
});
