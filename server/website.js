import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
};

export function isGameFile(path) {
  return (
    /^(?:(?:assets|textures|icons)\/[\w./-]+|index\.html|licenses\.txt|manifest\.webmanifest|sw\.js|favicon\.svg)$/.test(
      path,
    ) &&
    !/(?:^|\/)\./.test(path) &&
    Object.hasOwn(types, extname(path))
  );
}

/** The combined download contains a small, closed list of build assets. Load
 * them once at startup. HTTP requests only look up keys in this map. The
 * standalone party service has no manifest and keeps its original routes. */
export function loadWebsite(directory = new URL('./site/', import.meta.url)) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(new URL('files.json', directory), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  if (!Array.isArray(manifest) || !manifest.includes('index.html'))
    throw Error('Missing game index');
  const files = new Map();
  for (const path of manifest) {
    if (typeof path !== 'string' || !isGameFile(path)) throw Error('Unexpected game file ' + path);
    const bytes = readFileSync(new URL(path, directory));
    const type = types[extname(path)];
    const asset = {
      bytes,
      gzip: /^(text\/|application\/manifest|image\/svg)/.test(type) ? gzipSync(bytes) : null,
      type,
      cache: path.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      etag: 'W/"' + createHash('sha256').update(bytes).digest('hex') + '"',
    };
    files.set('/' + path, asset);
  }
  files.set('/', files.get('/index.html'));
  return (req, res, path) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const asset = files.get(path);
    if (!asset) return false;
    const compressed =
      asset.gzip && /(?:^|,)\s*gzip\s*(?:,|$)/i.test(req.headers['accept-encoding'] ?? '');
    const body = compressed ? asset.gzip : asset.bytes;
    res.setHeader('Content-Type', asset.type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', asset.cache);
    res.setHeader('ETag', asset.etag);
    res.setHeader('Vary', 'Accept-Encoding');
    if (req.headers['if-none-match'] === asset.etag) {
      res.writeHead(304);
      res.end();
      return true;
    }
    if (compressed) res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Length', body.length);
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  };
}
