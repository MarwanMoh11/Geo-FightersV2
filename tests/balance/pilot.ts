import type { Entity } from '../../src/core/world';
import type { UpgradeOption } from '../../src/systems/UpgradeSystem';
import { world } from '../../src/core/world.ts';
import { getBlockingObstacles, isPointInObstacle } from '../../src/core/LevelData.ts';
import type { ArenaId } from '../../src/core/LevelData.ts';
import { TRACK_HALF_WIDTH } from '../../src/systems/eventSites.ts';
import type { MapEvents } from '../../src/systems/MapEventSystem.ts';
import { markAt, STRIKE_RADIUS } from '../../src/systems/strikes.ts';
import { randomStream } from './headless.ts';
export { randomStream };

export type Style = 'idle' | 'orbit' | 'adaptive';
export interface Profile {
  fighter: string;
  arena: ArenaId;
  seed: number;
  style: Style;
  hz: number;
  seconds: number;
  curve: 'legacy' | 'live';
  finaleLevel: number;
}

const directions = Array.from({ length: 8 }, (_, i) => {
  const angle = (i * Math.PI) / 4;
  return { x: Math.cos(angle), z: Math.sin(angle) };
});

// Use the same lookahead as walls and loot. A warning can outweigh nearby
// loot, and the shallowest edge is preferable when every move is exposed.
function hazardCost(x: number, z: number, leaks: readonly Entity[], event: MapEvents['live']) {
  let depth = -Infinity;
  for (const zone of leaks) {
    const distance = Math.max(Math.abs(zone.position.x - x), Math.abs(zone.position.z - z));
    depth = Math.max(depth, (zone.size ?? 6) / 2 - distance);
  }
  if (event?.k === 'maglev') depth = Math.max(depth, TRACK_HALF_WIDTH - Math.abs(z));
  if (event?.k === 'strike' && !event.spent && event.marks) {
    const mark = markAt(event.marks, { x, z });
    if (mark) depth = Math.max(depth, STRIKE_RADIUS - Math.hypot(mark.x - x, mark.z - z));
  }
  return depth >= 0 ? 12 + 2 * depth : 0;
}

export function makePilot(player: Entity, style: Style, seed: number, events: () => MapEvents) {
  const random = randomStream(seed ^ 0xa55aad09);
  const input = player.input!;
  let next = 0;
  const preferred = [
    'monowire_lash',
    'drone_halo',
    'pulse_repeater',
    'smart_rail_needles',
    'emp_pulse_node',
    'overclock_engine',
    'power_cell',
    'cooling_system',
    'shield_matrix',
    'regen_module',
  ];
  const choose = (offers: UpgradeOption[]) => {
    if (!offers.length) throw new Error('Empty upgrade offer');
    if (style === 'idle' || random() < 0.2) return offers[Math.floor(random() * offers.length)];
    function weight(o: UpgradeOption) {
      if (o.type === 'health') return player.health!.current < player.health!.max * 0.35 ? 20 : -2;
      const n = preferred.indexOf(o.id);
      return (
        (n === -1 ? 0 : (preferred.length - n) * 0.7) +
        (o.type.startsWith('weapon') ? 4 : 0) +
        (o.type === 'weapon_new' && (player.weaponSlots?.length ?? 0) < 4 ? 4 : 0)
      );
    }
    return [...offers].sort((a, b) => weight(b) - weight(a))[0];
  };
  const protocol = (offers: string[]) =>
    offers.find((s) => /overclock|mirror|momentum/.test(s)) ?? offers[0];
  function move(time: number) {
    if (style === 'idle') return;
    if (style === 'orbit') {
      const dir = directions[2 * (Math.floor(time / 3) % 4)];
      input.x = dir.x;
      input.y = dir.z;
      return;
    }
    if (time < next) return;
    next = time + 0.2 + random() * 0.15;
    const { x, z } = player.position;
    const threats = [...world.with('isEnemy'), ...world.with('isEnemyProjectile')].filter(
      (e) => e.position.distanceToSquared(player.position) < 100 && !e.isVault && !e.phased,
    );
    const rewards = [
      ...world.with('isXP'),
      ...world.with('isChest'),
      ...world.with('isPickup'),
    ].filter((e) => e.position.distanceToSquared(player.position) < 196);
    const leaks = [...world.with('isAnomaly')].filter((e) => e.anomalyType === 'leak');
    const event = events().live;
    let best = -Infinity;
    const prevX = input.x,
      prevZ = input.y;
    for (const d of directions) {
      const px = x + d.x * 3.5,
        pz = z + d.z * 3.5;
      let weight = 1.4 * (prevX * d.x + prevZ * d.z) + random() * 0.6 - Math.hypot(px, pz) * 0.22;
      if (getBlockingObstacles().some((b) => isPointInObstacle(px, pz, b))) weight -= 18;
      weight -= hazardCost(px, pz, leaks, event);
      for (const threat of threats) {
        const horizon = threat.isEnemyProjectile ? 0.3 : 0.5;
        const dx = threat.position.x + threat.velocity.x * horizon - (x + d.x * 2.5);
        const dz = threat.position.z + threat.velocity.z * horizon - (z + d.z * 2.5);
        const distSq = dx * dx + dz * dz;
        if (distSq < 36) weight -= (threat.isBoss ? 80 : 12) / (distSq + 0.6);
      }
      let loot = 0;
      for (const item of rewards) {
        const dx = px - item.position.x,
          dz = pz - item.position.z;
        loot += (item.isChest ? 24 : item.isPickup ? 12 : 2) / (1 + (dx * dx + dz * dz) * 0.1);
      }
      weight += Math.min(7, loot);
      if (weight > best) {
        best = weight;
        input.x = d.x;
        input.y = d.z;
      }
    }
  }
  return { protocol, choose, move };
}
