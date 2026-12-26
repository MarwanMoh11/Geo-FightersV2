import { pathToFileURL } from 'node:url';
import { PROTOCOL_VERSION } from '../shared/protocol.js';

export const defaultEndpoint = 'https://MarwanMo11-geofighters-signaling.hf.space';

/** Validate endpoints before putting their public addresses in the client. */
export function publicOrigin(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Expected an absolute HTTPS origin.');
  }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new Error(
      'Expected an HTTPS origin without credentials, query or path. HTTP is allowed on loopback.',
    );
  return url.origin;
}

/** Read-only deployment preflight. Never print credentials or player names. */
export async function checkServer(endpoint, site) {
  const base = publicOrigin(endpoint);
  const origin = site ? publicOrigin(site) : undefined;
  const signal = AbortSignal.timeout(75_000);
  const start = performance.now();
  async function read(path) {
    const res = await fetch(new URL(path, base), {
      headers: origin ? { Origin: origin } : {},
      redirect: 'error',
      signal,
    });
    if (!res.ok)
      throw new Error(
        path +
          ' returned HTTP ' +
          res.status +
          (res.status === 403 ? ' — check ALLOWED_ORIGINS.' : ''),
      );
    const allowed = res.headers.get('access-control-allow-origin');
    if (origin && allowed !== '*' && allowed !== origin)
      throw new Error(path + ' does not allow requests from ' + origin);
    if (!res.headers.get('content-type')?.includes('application/json'))
      throw new Error(
        path +
          ' did not return JSON.' +
          (path === '/health'
            ? ' Verify the service URL and deploy the v2 party server first.'
            : ''),
      );
    return res.json();
  }
  const status = await read('/health');
  const healthMs = Math.round(performance.now() - start);
  if (status?.ok !== true || status.protocol !== PROTOCOL_VERSION) {
    const version = Number.isSafeInteger(status?.protocol) ? status.protocol : 'undeclared';
    throw new Error(
      'Incompatible party server. Expected protocol ' +
        PROTOCOL_VERSION +
        ', received ' +
        version +
        '. Upgrade the server before publishing this client.',
    );
  }
  if (status.scores === 'error')
    throw new Error('Score storage failed. Check the leaderboard file and mount before release.');
  const [ice, board] = await Promise.all([read('/ice'), read('/leaderboard?limit=1')]);
  if (
    !Array.isArray(ice?.iceServers) ||
    ice.iceServers.some(
      (entry) =>
        !Array.isArray(entry?.urls) ||
        !entry.urls.length ||
        entry.urls.some((url) => typeof url !== 'string' || !/^turns?:\S+$/i.test(url)) ||
        typeof entry.username !== 'string' ||
        !entry.username ||
        typeof entry.credential !== 'string' ||
        !entry.credential,
    )
  )
    throw new Error('Invalid ICE service response. Check TURN_URLS and TURN_SECRET.');
  if (
    !Array.isArray(board?.entries) ||
    board.entries.length > 1 ||
    !Number.isSafeInteger(board.total) ||
    board.total < board.entries.length
  ) {
    throw new Error('Invalid leaderboard response.');
  }
  const scores = ['file', 'memory'].includes(status.scores) ? status.scores : 'unknown';
  return {
    base,
    origin,
    protocol: status.protocol,
    healthMs,
    turn: ice.iceServers.length > 0,
    scores,
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const report = await checkServer(
      process.argv[2] || process.env.VITE_SIGNALING_SERVER_URL || defaultEndpoint,
      process.argv[3],
    );
    console.log(
      'Party server',
      report.base,
      'passed protocol',
      report.protocol,
      'and leaderboard checks.',
    );
    console.log(
      'Health response',
      report.healthMs + 'ms.',
      report.origin ? 'CORS passed for ' + report.origin + '.' : 'No web origin checked.',
    );
    console.log(
      report.scores === 'file'
        ? 'File storage configured. Verify scores survive a service restart.'
        : report.scores === 'memory'
          ? 'Scores are temporary. Configure a persistent leaderboard file before release.'
          : 'Score storage was not reported. Check the leaderboard configuration.',
    );
    console.log(
      report.turn
        ? 'TURN credentials offered.'
        : 'TURN disabled. Direct links and the server relay remain available.',
    );
  } catch (e) {
    console.error('Server check failed.', e.message);
    process.exitCode = 1;
  }
}
