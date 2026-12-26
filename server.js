import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { Server } from 'socket.io';
import { registerRooms } from './server/rooms.js';
import { createHttpHandler, sanitizeName } from './server/http.js';
import { loadWebsite } from './server/website.js';
import { MAX_POLL_FRAME_CHARS } from './shared/protocol.js';

export function createGameServer(options = {}) {
  const allowed = (options.origins ?? process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allow = (origin) => !origin || !allowed.length || allowed.includes(origin);
  const server = createServer(createHttpHandler({ ...options, allow }));
  const io = new Server(server, {
    cors: { origin: (origin, cb) => cb(null, allow(origin)), methods: ['GET', 'POST'] },
    allowRequest: (req, cb) => cb(null, allow(req.headers.origin)),
    maxHttpBufferSize: MAX_POLL_FRAME_CHARS + 4096,
    pingInterval: 8000,
    pingTimeout: 12000,
  });
  const party = registerRooms(io, { ...options, sanitizeName });
  return {
    server,
    io,
    party,
    close: async () => {
      party.close();
      await io.close();
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { server, close } = createGameServer({ website: loadWebsite() });
  const port = Number(process.env.PORT || 3001);
  server.listen(port, () =>
    console.log('[GeoFighters] Party server listening on', server.address().port),
  );
  // Stop accepting new work and finish in-flight HTTP writes on a normal
  // service stop, including when Node is the container's PID 1.
  process.once('SIGTERM', close);
  process.once('SIGINT', close);
}
