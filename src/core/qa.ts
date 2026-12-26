/** Development-only access to the game loop's own modules. Importing a
 * second module graph from the console would create a separate ECS/socket. */
import { initBalanceHarness } from './BalanceHarness';
import * as audio from './audio';
import * as loadout from './loadout';
import { WEAPONS } from './WeaponRegistry';
import * as fields from '../systems/weaponFields';
import * as net from './network';
import * as factories from './factories';
import * as breach from '../systems/BreachSystem';
import * as anomaly from '../systems/AnomalySystem';
import * as pickup from '../systems/PickupSystem';
import * as chest from '../systems/ChestSystem';
import * as loot from '../systems/LootSystem';
import * as upgrade from '../systems/UpgradeSystem';
import * as events from '../systems/MapEventSystem';
import * as timeline from '../systems/TimelineSpawner';
import * as boss from '../systems/FinaleBoss';
import * as combat from '../systems/CombatPlayers';

export function initQa() {
  initBalanceHarness();
  Object.assign(window, {
    __coop: {
      net,
      fields,
      audio,
      loadout,
      weapons: WEAPONS,
      factories,
      breach,
      anomaly,
      pickup,
      chest,
      loot,
      upgrade,
      events,
      timeline,
      boss,
      combat,
    },
  });
}
