/** Production guide. Scroll all the way to the finale at common phone sizes.
 * Every portrait and first-appearance tip must fit without horizontal panning. */
import assert from 'node:assert/strict';
import { withGame } from './harness.mjs';

await withGame(
  async ({ open, shot }) => {
    for (const [width, height] of [
      [1440, 900],
      [320, 568],
      [844, 390],
    ]) {
      const touch = width < 1000;
      const p = await open('Scout', { debug: false, touch, viewport: { width, height } });
      const help = p.getByRole('button', { name: /How to play/i });
      await help.click();
      const guide = p.getByRole('dialog', { name: 'How to play' });
      const tab = (name) => guide.getByRole('tab', { name, exact: true });
      await tab('Controls').waitFor();
      if (touch) await tab('Enemies').tap();
      else {
        await tab('Controls').focus();
        await p.keyboard.press('End');
      }
      const panel = guide.getByRole('tabpanel', { name: 'Enemies' });
      await panel.waitFor();
      const items = panel.getByRole('listitem');
      assert.equal(await items.count(), 12);
      assert.equal(await items.getByRole('img').count(), 12);
      const difficulties = await guide.evaluate((root) => {
        const all = [...root.querySelectorAll('[role=tab],li,li h3,li p,[role=tabpanel]')];
        return all
          .filter((el) => el.scrollWidth > el.clientWidth + 1 || !el.getClientRects().length)
          .map((el) => el.textContent.trim().slice(0, 60));
      });
      assert.deepEqual(difficulties, [], width + 'px guide');
      const portraits = await items
        .getByRole('img')
        .evaluateAll((nodes) => nodes.map((el) => el.getAttribute('aria-label')));
      assert.equal(new Set(portraits).size, 12);
      await p.waitForTimeout(360);
      await shot(p, 'enemies-' + width);
      await guide.locator('.menu-scroll').evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      const final = panel.getByRole('heading', { name: 'System Corruption' });
      await final.waitFor();
      await p.waitForTimeout(330);
      assert.ok(
        await final.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return (
            box.top >= 0 &&
            box.bottom <= innerHeight &&
            el.contains(document.elementFromPoint(box.x + 1, box.y + 1))
          );
        }),
      );
      await shot(p, 'enemies-last-' + width);
      await tab('The run').click();
      await guide.getByText(/18 seconds/i).waitFor();
      await tab('Systems').click();
      assert.equal(await guide.locator('figure').count(), 4);
      await tab('Co-op').click();
      await guide.getByText(/15-second menu shield/).waitFor();
      if (height < 500) await guide.getByRole('button', { name: 'Close', exact: true }).tap();
      else await guide.getByRole('button', { name: /Got it/i }).click();
      await guide.waitFor({ state: 'detached' });
      if (!touch) assert.equal(await help.evaluate((el) => el === document.activeElement), true);
      await p.close();
    }
    console.log(
      '✓ All 12 illustrated opponents, encounter times, tactics, tutorial tabs and keyboard focus at desktop and phone sizes',
    );
  },
  { release: true },
);
