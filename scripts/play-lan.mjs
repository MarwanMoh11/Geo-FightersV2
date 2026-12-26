/** A private Wi-Fi game from a temporary production build. Only the selected
 * interface serves files. Vite's dev server and the source tree stay private. */
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { isIPv4 } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, preview } from 'vite';
import { createGameServer } from '../server.js';

const privateRange = /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/;
const virtual = /^(?:utun|tun|tap|wg|bridge|veth|virbr|vmnet|vbox|docker|tailscale|vEthernet)/i;

export function lanHost(interfaces, requested) {
  const addresses = new Map();
  for (const [device, entries] of Object.entries(interfaces))
    for (const { address, internal } of entries ?? [])
      if (!internal && isIPv4(address) && privateRange.test(address))
        addresses.set(address, device);

  if (requested) {
    if (addresses.has(requested)) return requested;
    throw Error('GAME_HOST must be a private IPv4 address assigned to this computer.');
  }
  const hosts = [...addresses.keys()].filter((address) => !virtual.test(addresses.get(address)));
  if (hosts.length === 1) return hosts[0];
  if (!hosts.length)
    throw Error('No private Wi-Fi or Ethernet address found. Join a network or use npm run play.');
  throw Error(
    'Multiple networks found. Set GAME_HOST to the address shared with your friends.\n' +
      hosts.map((ip) => addresses.get(ip) + '   GAME_HOST=' + ip + ' npm run play:lan').join('\n'),
  );
}

export async function startLanGame({
  host,
  port,
  hostname = host,
  leaderboardFile = './leaderboard.json',
}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error('Set GAME_PORT to a port between 1 and 65535.');
  const origin = 'http://' + hostname + ':' + port;
  const root = await mkdtemp(join(tmpdir(), 'geofighters-lan-'));
  const party = createGameServer({ origins: origin, leaderboardFile });
  let site, closing;
  function close() {
    closing ??= Promise.all([site?.close(), party.close()]).finally(() =>
      rm(root, { recursive: true, force: true }),
    );
    return closing;
  }
  try {
    // Override a developer's public endpoint in this one temporary build.
    await build({
      logLevel: 'error',
      define: { 'import.meta.env.VITE_SIGNALING_SERVER_URL': JSON.stringify(origin) },
      build: { outDir: root, emptyOutDir: true },
    });
    party.server.listen(0, '127.0.0.1');
    await once(party.server, 'listening');
    const target = 'http://127.0.0.1:' + party.server.address().port;
    site = await preview({
      root,
      configFile: false,
      logLevel: 'error',
      build: { outDir: root },
      preview: {
        host,
        port,
        strictPort: true,
        open: false,
        cors: false,
        allowedHosts: [hostname],
        proxy: {
          '/socket.io/': { target, ws: true },
          '^/(?:health|ice|leaderboard)(?:[?]|$)': target,
        },
      },
    });
    return { origin, close };
  } catch (error) {
    await close();
    throw error;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const host = lanHost(networkInterfaces(), process.env.GAME_HOST);
    const game = await startLanGame({ host, port: Number(process.env.GAME_PORT || 5173) });
    console.log('GeoFighters on your local network   ' + game.origin + '/');
    console.log('Open this address on the same Wi-Fi, choose Play with friends and host a lobby.');
    console.log('Use a trusted network. Ctrl+C stops the game and party server.');
    process.once('SIGINT', game.close);
    process.once('SIGTERM', game.close);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
