/** Local one-command party. Leave the normal Vite and server entry points
 * independent for developers testing custom backends and deployments. */
import { once } from 'node:events';
import { createServer } from 'vite';
import { createGameServer } from '../server.js';

const host = '127.0.0.1';
const port = Number(process.env.GAME_PORT || 5173);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error('Set GAME_PORT to a port between 1 and 65535.');
const origin = 'http://' + host + ':' + port;
const party = createGameServer({ origins: origin, leaderboardFile: './leaderboard.json' });
let game;
let closing;
function shutdown() {
  closing ??= Promise.all([game?.close(), party.close()]);
  return closing;
}

try {
  party.server.listen(0, host);
  await once(party.server, 'listening');
  const endpoint = 'http://' + host + ':' + party.server.address().port;
  process.env.VITE_SIGNALING_SERVER_URL = endpoint;
  game = await createServer({ server: { host, port, strictPort: true, open: false } });
  await game.listen();
  console.log('GeoFighters ready at ' + origin + '/');
  console.log('Local party server ' + endpoint);
  console.log(
    'Open the game in another browser profile to join a private lobby. Ctrl+C stops both servers.',
  );
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch (error) {
  await shutdown();
  console.error(error.message);
  if (/port .* in use/i.test(error.message))
    console.error('Try GAME_PORT=' + (port === 65535 ? 5173 : port + 1) + ' npm run play');
  process.exitCode = 1;
}
