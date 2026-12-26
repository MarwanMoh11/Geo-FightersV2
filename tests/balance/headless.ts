import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

export function randomStream(seed: number) {
  let n = seed >>> 0;
  return () => {
    n = (n + 0x6d2b79f5) >>> 0;
    let t = Math.imul(n ^ (n >>> 15), 1 | n);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Capture the setup stream for Three's UUIDs and hit particles. The worker
 * then switches to the match stream before the first real protocol offer.
 * Keep this hook local to the balance worker, away from ordinary unit tests.
 */
export function isolateCosmetics() {
  return registerHooks({
    load(url, context, next) {
      const result = next(url, context);
      if (!url.endsWith('/three.core.js') && !url.endsWith('/combatEffects.ts')) return result;
      const code = result.source;
      if (!code) throw new Error('Missing cosmetic module source for ' + url);
      const source = typeof code === 'string' ? code : new TextDecoder().decode(code);
      return {
        ...result,
        source:
          'const cosmeticRandom = Math.random;\n' +
          source.replaceAll('Math.random(', 'cosmeticRandom('),
      };
    },
  });
}

/** Replace browser-only outputs before loading the real ECS in a Node worker. */
export function installOfflineModules(curve: 'live' | 'legacy' = 'live') {
  // Use the same gameplay modules in both profiles. Headless processes have no
  // speakers, browser account, or online submissions. No disk save is opened.
  const replacements = new Map<string, string>();
  for (const name of ['audio', 'leaderboard']) {
    const source = readFileSync(new URL('../../src/core/' + name + '.ts', import.meta.url), 'utf8');
    const exports = [...source.matchAll(/export (?:async )?function (\w+)/g)].map(
      ([, fn]) => 'export function ' + fn + '(){}',
    );
    replacements.set(name, 'data:text/javascript,' + encodeURIComponent(exports.join('\n')));
  }
  if (curve === 'legacy') {
    // Override just the per-level target. The actual collection path, banking,
    // XP modifiers, overload meter and multi-level queue remain in LootSystem.
    const real = new URL('../../src/core/XPManager.ts', import.meta.url).href;
    const source =
      'export * from ' +
      JSON.stringify(real) +
      '; export function xpToAdvance(level) {let cost=100; for(let n=1;n<level;n++)cost=Math.floor(cost*1.2); return cost}';
    replacements.set('XPManager', 'data:text/javascript,' + encodeURIComponent(source));
  }
  return registerHooks({
    resolve(spec, context, next) {
      const match = spec.match(/(?:^|\/)(audio|leaderboard|XPManager)(?:\.ts)?$/);
      const url = match && !spec.startsWith('file:') && replacements.get(match[1]);
      return url ? { shortCircuit: true, url } : next(spec, context);
    },
  });
}
