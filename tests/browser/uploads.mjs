/** Watch real WebGL writes in a stock browser build, including overloads
 * which specify a subrange of a typed array in elements rather than bytes. */
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { preview } from 'vite';
import { withGame } from './harness.mjs';

function installMeter() {
  const gl = WebGL2RenderingContext.prototype;
  const write = gl.bufferSubData;
  const samples = [];
  let bytes = 0;
  gl.bufferSubData = function (target, offset, view, start = 0, length = 0) {
    const size = view.BYTES_PER_ELEMENT ?? 1;
    bytes += length ? length * size : view.byteLength - start * size;
    return write.apply(this, arguments);
  };
  function frame() {
    const clock = document.querySelector('.hud-top time')?.textContent?.trim();
    if (clock === '00:01' || clock === '00:02') samples.push(bytes);
    bytes = 0;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  window.uploadSamples = samples;
}

async function measure(page, label) {
  await page.locator('.play-cta:enabled').click();
  await page.locator('.onb-skip').click();
  await page.locator('.proto-card').first().click();
  await page
    .locator('.hud-top time')
    .filter({ hasText: /00:0[3-9]/ })
    .waitFor();
  const samples = await page.evaluate(() => window.uploadSamples);
  await page.close();
  assert.ok(samples.length > 10, 'No active first-wave interval');
  samples.sort((a, b) => a - b);
  const percentile = (q) => samples[Math.floor(q * samples.length)];
  const stats = { frames: samples.length, median: percentile(0.5), p95: percentile(0.95) };
  assert.ok(stats.median > 0, 'No WebGL uploads observed');
  console.log(label, 'bufferSubData bytes per frame', stats);
  return stats;
}

await withGame(
  async ({ open }) => {
    const pilot = () => open('Pilot', { debug: false, quality: 'high', initialise: installMeter });
    const comparison = process.env.GEO_COMPARE_WEB_DIR;
    let baseline;
    if (comparison) {
      const root = resolve(comparison);
      const site = await preview({
        configFile: false,
        root,
        logLevel: 'error',
        build: { outDir: root },
        preview: { host: '127.0.0.1', port: 0, open: false },
      });
      try {
        const p = await pilot();
        await p.goto('http://127.0.0.1:' + site.httpServer.address().port);
        baseline = await measure(p, 'Previous');
      } finally {
        await site.close();
      }
    }
    const current = await measure(await pilot(), 'Current');
    // Even one full 3,000-matrix upload would add 192 kB on every frame.
    assert.ok(current.p95 < 128 * 1024, 'Unexpected full-capacity GPU upload');
    if (baseline)
      console.log(
        'Median reduction',
        (100 * (1 - current.median / baseline.median)).toFixed(1) + '%',
      );
  },
  { release: true },
);
