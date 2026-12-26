import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8'));

/** Social crawlers need an absolute image URL. Keep every game asset relative
 * and leave the original invitation URL (including its room code) intact. */
export function shareImageUrl(value?: string) {
  const base = new URL(value || 'https://marwanmoh11.github.io/Geo-FightersV2/');
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash)
    throw new Error('VITE_PUBLIC_GAME_URL must be a public HTTPS directory.');
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  return new URL('icons/share.jpg', base).href;
}

function shareCard(): Plugin {
  let image: string;
  return {
    name: 'geo-share-card',
    configResolved(config) {
      image = shareImageUrl(config.env.VITE_PUBLIC_GAME_URL);
    },
    transformIndexHtml() {
      return [
        { tag: 'meta', attrs: { property: 'og:image', content: image }, injectTo: 'head-prepend' },
        { tag: 'meta', attrs: { name: 'twitter:image', content: image }, injectTo: 'head-prepend' },
      ];
    },
  };
}

/**
 * The entry point loads the game and its CSS asynchronously. Include all
 * emitted chunks (even the ones this device has never loaded) plus public
 * assets, relative to the service worker's scope on each deployment.
 */
export function stampServiceWorker(outDir: string, emitted: string[]) {
  const swPath = resolve(outDir, 'sw.js');
  const source = readFileSync(swPath, 'utf-8');
  if (!source.includes('__BUILD_ID__') || !source.includes("['__PRECACHE_ASSETS__']")) {
    throw new Error('Missing offline build placeholders in public/sw.js');
  }
  const files = [
    'index.html',
    'manifest.webmanifest',
    'licenses.txt',
    'favicon.svg',
    ...emitted.filter((name) => name.startsWith('assets/') && !name.endsWith('.map')),
    ...['icons', 'textures'].flatMap((dir) =>
      readdirSync(resolve(outDir, dir), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) =>
          relative(outDir, resolve(entry.parentPath, entry.name)).split(sep).join('/'),
        ),
    ),
  ].sort();
  // Stable for identical builds. Changes to the worker or any offline
  // file must also invalidate the cache when the package version is unchanged.
  const hash = createHash('sha256').update(source);
  for (const file of files) hash.update(file).update(readFileSync(resolve(outDir, file)));
  const buildId = hash.digest('hex').slice(0, 20);
  const paths = files.map((file) => (file === 'index.html' ? './' : file));
  const stamped = source
    .replace('__BUILD_ID__', buildId)
    .replace("['__PRECACHE_ASSETS__']", JSON.stringify(paths));
  writeFileSync(swPath, stamped);
}

// Bundle the notices for the packages that actually contributed code, plus
// the three self-hosted font families. Check both HTML and portal ZIP builds.
const notices: Plugin = {
  name: 'distribution-notices',
  apply: 'build',
  generateBundle(_, bundle) {
    const modules = new Set([
      '@fontsource-variable/inter',
      '@fontsource/orbitron',
      '@fontsource/jetbrains-mono',
    ]);
    for (const file of Object.values(bundle)) {
      if (file.type !== 'chunk') continue;
      for (const id of Object.keys(file.modules)) {
        const match = id.match(/node_modules\/((?:@[^/]+\/)?[^/]+)/);
        if (match) modules.add(match[1]);
      }
    }
    const text = [readFileSync('LICENSE', 'utf8').trim()];
    for (const name of [...modules].sort()) {
      const root = resolve('node_modules', name);
      const license = readdirSync(root).find((file) => /^licen[cs]e(?:\.(?:txt|md))?$/i.test(file));
      if (!license) throw new Error('Missing distribution notice for ' + name);
      text.push(name + '\n\n' + readFileSync(resolve(root, license), 'utf8').trim());
    }
    this.emitFile({
      type: 'asset',
      fileName: 'licenses.txt',
      source: text.join('\n\n------------------------------------------------\n\n') + '\n',
    });
  },
};

const offlineRelease: Plugin = {
  name: 'stamp-sw',
  apply: 'build',
  writeBundle(options, bundle) {
    stampServiceWorker(options.dir ?? 'dist', Object.keys(bundle));
  },
};

export default defineConfig(({ command, mode }) => ({
  // Relative base so the built game runs from any subpath — required for web
  // game portals (CrazyGames, itch.io, GameDistribution…) that host uploads
  // under nested URLs. Root-hosted deploys (Netlify/Render) are unaffected.
  base: './',
  plugins: [svelte(), shareCard(), notices, offlineRelease],
  define: {
    __GEO_TOOLS__: JSON.stringify(command === 'serve' || mode === 'qa'),
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  build: {
    target: 'esnext',
    // Split the heavyweight vendors into parallel-loadable chunks so the
    // loading bar moves sooner on portal embeds.
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/three/build/three.core.js')) return 'geometry';
          if (id.includes('node_modules/three')) return 'three';
          if (id.includes('socket.io')) return 'net';
        },
      },
    },
  },
}));
