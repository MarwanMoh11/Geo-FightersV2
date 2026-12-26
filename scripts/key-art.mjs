/** Rebuild the press art from the shipping menu with node scripts/key-art.mjs.
 * Only the local capture page contains this layout. The client gains no
 * capture hooks, extra dependencies or alternate code paths. */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { withGame } from '../tests/browser/harness.mjs';

const press = 'releases/press';
const css = await readFile(new URL('./key-art.css', import.meta.url), 'utf8');

// Each composition keeps the logo and the cockpit inside the central safe
// area. Positions are in artboard units, angles in degrees, widths in pixels.
const covers = {
  wide: {
    size: [1920, 1080],
    logo: [539, 471, 891],
    gate: [1410, 492, 477],
    pilots: [
      ['TITAN', 806, 843, 407, -27],
      ['LASH', 1660, 242, 418, -18],
      ['CYPHER', 1380, 490, 924, -22],
    ],
    bolts: [-149, -132],
    shards: [
      [42, 174, 2.9, -31],
      [231, 206, 0.71, 15],
      [794, 83, 0.91, -12],
      [947, 227, 1.24, 21],
      [612, 773, 0.75, 33],
      [319, 956, 2.5, 24],
      [1731, 870, 1.82, 24],
      [1901, 954, 4.6, 31],
    ],
  },
  square: {
    size: [1080, 1080],
    logo: [534, 189, 846],
    gate: [549, 651, 437],
    bolts: [-118, -91],
    pilots: [
      ['TITAN', 176, 490, 274, -28],
      ['LASH', 873, 829, 324, 9],
      ['CYPHER', 545, 610, 836, -14],
    ],
    shards: [
      [6, 223, 2.15, 29],
      [995, 384, 1.28, -20],
      [1017, 547, 0.48, 13],
      [57, 734, 0.85, -31],
      [77, 940, 3.3, 20],
      [1032, 1055, 3.2, -14],
    ],
  },
  portrait: {
    size: [1080, 1920],
    logo: [533, 319, 894],
    gate: [543, 913, 502],
    bolts: [-145, -132],
    pilots: [
      ['TITAN', 202, 1280, 368, 12],
      ['LASH', 868, 1226, 346, -10],
      ['CYPHER', 528, 875, 968, -10],
    ],
    shards: [
      [30, 67, 2.4, -23],
      [800, 90, 0.9, 18],
      [119, 595, 1.54, 24],
      [243, 531, 0.47, -21],
      [871, 655, 0.86, 37],
      [1058, 551, 3.2, -16],
      [371, 1420, 0.96, 14],
      [745, 1606, 1.63, 33],
      [88, 1694, 4.4, 21],
      [1055, 1843, 5.8, -15],
    ],
  },
};

async function menuArt(page) {
  const logo = await page.locator('.brand h1').evaluate((el) => el.outerHTML);
  const shard = await page.locator('.platform defs g[id$="-shard"]').evaluate((g) => g.innerHTML);
  const city = await page.locator('.environment svg').evaluate((el) => el.innerHTML);
  const styles = await page
    .locator('link[rel=stylesheet]')
    .evaluateAll((s) => s.map((l) => l.href));
  assert.ok(styles.length, 'The production menu stylesheet did not load.');
  await page.getByRole('button', { name: /^Fighters,/i }).click();
  const pilots = {};
  for (const name of ['CYPHER', 'LASH', 'TITAN']) {
    const art = page.locator('.rail .thumb[aria-label^="' + name + '"] .mini svg');
    pilots[name] = await art.evaluate((s) => ({ color: s.style.color, body: s.innerHTML }));
    assert.ok(pilots[name].color && pilots[name].body.includes('linearGradient'));
  }
  return { logo, shard, city, styles, pilots };
}

function repeat(n, make) {
  return Array.from({ length: n }, (_, i) => make(i)).join('');
}

function sky(w, h) {
  // Stable points and streaks. Rebuilding a cover never rerolls the scene.
  let seed = 295;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  return repeat(510, (i) => {
    const x = Math.round(w * rand()),
      y = Math.round(h * rand());
    const length = i % 9 === 0 ? 14 + Math.round(rand() * 138) : 1 + Math.round(rand() * 3);
    const width = i % 8 === 0 ? 3 : 1.6;
    const tint = ['#c5edff', '#6bd9ff', '#abb0ff', '#ff55bf'][i % 4];
    return `<path d="M${x} ${y}l${length * 0.48} ${length}" stroke="${tint}" stroke-width="${width}"
      opacity="${(rand() * 0.62 + 0.1) * (length > 10 ? 0.53 : 1)}"/>`;
  });
}

function portal([x, y, radius]) {
  return `<g transform="translate(${x} ${y}) scale(${radius / 500}) rotate(-20)">
    <circle r="790" fill="url(#halo)"/>
    <g fill="none" stroke="url(#gate)">
      <circle r="512" stroke-width="3" stroke-dasharray="16 45 4 3"/>
      <circle r="483" stroke="#090f30" stroke-width="42" stroke-dasharray="238 15"/>
      <circle r="501" stroke-width="4" stroke-dasharray="116 3 9 3"/>
      <circle r="482" stroke-width="19" stroke-dasharray="3 11" opacity=".39"/>
      <circle r="455" stroke-width="9" stroke-dasharray="341 14 76 4 16 25" class="glow"/>
      <circle r="445" stroke-width="2.5"/>
      <circle r="421" stroke-width="3" stroke-dasharray="108 310 27 6"/>
      <circle r="361" stroke-width="1.5" stroke-dasharray="1 9"/>
    </g>
    ${repeat(
      12,
      (i) => `<g transform="rotate(${30 * i})">
      <path d="M-54-510H54L72-481L48-464H-48L-72-481Z" fill="#10183d" stroke="#475d9b" stroke-width="2"/>
      <path d="M-54-510H54L62-497H-62Z" fill="#2a4781"/>
      <path d="M-40-485H40L32-475H-32Z" fill="${i < 7 ? '#63f7ff' : '#fc56b0'}"/>
      <path d="M-14-460H14L0-437Z" fill="#9ac7ff"/>
    </g>`,
    )}
  </g>`;
}

const engines = { CYPHER: [-62, 62], TITAN: [-38, 38], LASH: [0] };
function thrusters(name, color) {
  const trail = 'plasma-' + name;
  return `
    <defs><linearGradient id="${trail}" x2="0" y2="1">
      <stop stop-color="white"/><stop offset=".12" stop-color="${color}"/>
      <stop offset=".64" stop-color="${color}" stop-opacity=".21"/>
      <stop offset="1" stop-color="${color}" stop-opacity="0"/>
    </linearGradient></defs>
    ${engines[name]
      .map(
        (
          offset,
        ) => `<g transform="translate(${offset} ${name === 'TITAN' ? 57 : 43})" fill="url(#${trail})">
      <path d="M-15 0H15L36 429H-29Z" opacity=".35"/>
      <path d="M-9 0H9L5 235L1 529L-4 290Z"/>
      <path d="M-14 0L-17 424H-14ZM16 0L19 278H17Z"/>
      <path d="M-4 0H4L0 155Z" fill="white"/>
    </g>`,
      )
      .join('')}`;
}

function salvo(bolts) {
  return bolts
    .map(
      (y, i) => `<g transform="translate(${i === 0 ? -67 : 67} ${y})" class="glow">
    <path d="M0-12L-5 1L0 ${-y - 73}L5 1Z" fill="url(#plasma-CYPHER)"/>
    <path d="M0-15L4-1L0 10L-4-1Z" fill="#7cffff"/>
    <path d="M0-14L2-1L0 8L-2-1Z" fill="#fff"/>
  </g>`,
    )
    .join('');
}

function formation(menu, layout) {
  // Project the exhausts behind the entire squad so no jet crosses a wing.
  const fly = (paint) =>
    layout.pilots
      .map(([name, x, y, width, rotation]) => {
        const { color, body } = menu.pilots[name];
        return `<g transform="translate(${x} ${y}) rotate(${rotation}) scale(${width / 400})" color="${color}">
      ${paint(name, color, body)}
    </g>`;
      })
      .join('');
  return (
    fly(thrusters) +
    fly(
      (name, color, body) => `
    <defs><g id="craft-${name}">${body}</g></defs>
    <use href="#craft-${name}" class="hull"/>
    <use href="#craft-${name}"/>
    <path d="M-97-20L-7-21.3L0-28L6-21.3L97-20L6-19L0-12L-7-19Z" fill="white" opacity=".76"/>
    ${name === 'CYPHER' ? salvo(layout.bolts) : ''}`,
    )
  );
}

function poster(menu, layout) {
  const [w, h] = layout.size;
  const [cx, cy] = layout.logo;
  const [gx, gy] = layout.gate;
  const cityWidth = Math.max(w, 1780);
  return `<main style="--x:${(100 * gx) / w}%;--y:${(100 * gy) / h}%">
    <svg class="scene" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice" fill="none">
      <defs>
        <g id="crystal">${menu.shard}</g>
        <linearGradient id="gate" x1=".05" x2=".78" y1=".96" y2=".13">
          <stop stop-color="#ff4a9d"/><stop offset=".29" stop-color="#9749ff"/>
          <stop offset=".62" stop-color="#2095ff"/><stop offset="1" stop-color="#7dfcff"/>
        </linearGradient>
        <radialGradient id="halo">
          <stop stop-color="#091744"/><stop offset=".42" stop-color="#0950b9" stop-opacity=".7"/>
          <stop offset=".56" stop-color="#199bff" stop-opacity=".53"/>
          <stop offset=".61" stop-color="#125ac7" stop-opacity=".5"/>
          <stop offset="1" stop-color="#101553" stop-opacity="0"/>
        </radialGradient>
      </defs>
      ${sky(w, h)}
      <svg x="${(w - cityWidth) / 2}" y="${h - 548}" width="${cityWidth}" height="670"
        viewBox="0 0 1600 900" preserveAspectRatio="none" opacity=".75">${menu.city}</svg>
      ${portal(layout.gate)}
      ${formation(menu, layout)}
      ${layout.shards
        .map(
          ([x, y, s, a]) => `<use class="shard" href="#crystal"
        transform="translate(${x} ${y}) rotate(${a}) scale(${s})"/>`,
        )
        .join('')}
    </svg>
    <header style="left:${(100 * cx) / w}%;top:${(100 * cy) / h}%">${menu.logo}</header>
  </main>`;
}

async function capture(page, stage, menu, name, width, height) {
  const share = name === 'share';
  const layout = share ? covers.wide : covers[name];
  await page.setViewportSize({ width, height });
  // Fresh documents keep Chrome from reusing composited rows across crops.
  await page.goto(stage);
  await page.locator('body').evaluate(
    (el, markup) => {
      el.innerHTML = markup;
    },
    poster(menu, layout),
  );
  await page.locator('h1').evaluate(async (el, fraction) => {
    const fonts = await el.ownerDocument.fonts.load('800 100px Orbitron');
    if (!fonts.length) throw new Error('Missing original Orbitron 800 wordmark typeface.');
    await el.ownerDocument.fonts.ready;
    el.style.fontSize = '100px';
    const viewport = el.ownerDocument.documentElement;
    el.style.fontSize =
      (100 * viewport.clientWidth * fraction) / el.getBoundingClientRect().width + 'px';
    const rect = el.getBoundingClientRect();
    if (
      rect.left < viewport.clientWidth * 0.04 ||
      rect.right > viewport.clientWidth * 0.96 ||
      rect.top < viewport.clientHeight * 0.04 ||
      rect.bottom > viewport.clientHeight * 0.96
    ) {
      throw new Error('The wordmark falls outside the safe area.');
    }
  }, layout.logo[2] / layout.size[0]);
  const file = share ? 'public/icons/share.jpg' : press + '/key-art-' + name + '.png';
  let bytes;
  if (share) {
    for (let quality = 94; quality >= 62; quality -= 2) {
      bytes = await page.screenshot({ type: 'jpeg', quality, scale: 'css' });
      if (bytes.length <= 150000) break;
    }
    assert.ok(bytes.length <= 150000, 'Share card exceeds 150 KB.');
  } else bytes = await page.screenshot({ type: 'png', scale: 'css' });
  await writeFile(file, bytes);
  console.log(file, width + '×' + height, bytes.length + ' bytes');
}

await mkdir(press, { recursive: true });
// Pin to Playwright's bundled headless shell for reproducible rasterization.
// Install once with npx playwright install --only-shell chromium.
process.env.GEO_CHROME_CHANNEL ??= '';
await withGame(
  async ({ open, url }) => {
    const page = await open('Studio', { debug: false, quality: 'low' });
    const menu = await menuArt(page);
    // Serve the static sheet on the production bundle's loopback origin so
    // scoped wordmark rules and self-hosted fonts resolve exactly as in play.
    const stage = url + 'key-art.html';
    await page.route(stage, (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><meta charset="utf-8">
    ${menu.styles.map((src) => `<link rel="stylesheet" href="${src}">`).join('')}
    <style>${css}</style><body></body>`,
      }),
    );
    for (const [name, layout] of Object.entries(covers))
      await capture(page, stage, menu, name, ...layout.size);
    if (!process.argv.includes('--press-only'))
      await capture(page, stage, menu, 'share', 1200, 630);
  },
  { release: true },
);
