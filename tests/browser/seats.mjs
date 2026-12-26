/** Use the production lobby and real disconnects. A browser returning in
 * the same tab has its original ticket. No client gameplay hooks are used. */
import assert from 'node:assert/strict';
import { attach, press } from './controller.mjs';
import { withGame } from './harness.mjs';

await withGame(
  async ({ game, open, shot, url }) => {
    const compact = { width: 320, height: 568 };
    const host = await open('Flight Lead', {
      debug: false,
      relay: true,
      touch: true,
      viewport: compact,
      initialise: attach,
    });
    const button = (page, name) => page.getByRole('button', { name });
    await button(host, /play with friends/i).tap();
    await button(host, /host a lobby/i).tap();
    const room = await host.locator('.lobby-code').innerText();
    const lobby = game.party.rooms.get(room);
    const leader = lobby.hostId;
    const name = 'WWWWWWWWWWWW';
    const options = { room, debug: false, relay: true };
    const away = await open(name, options);
    const ready = await open(name, options);
    await button(ready, /ready up/i).click();
    const visible = (on) =>
      host.evaluate((on) => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: !on });
        document.dispatchEvent(new Event('visibilitychange'));
      }, on);
    await visible(false);
    await host.waitForTimeout(3500);
    assert.equal(lobby.players.get(leader).visible, false);
    assert.equal(lobby.hostId, leader, 'The invitation cost the host their role');
    await visible(true);
    console.log(
      '✓ The lobby host kept control across an app switch longer than the combat handoff',
    );
    const seat = host.locator('.lobby-row[data-seat="2"]');
    const free = button(seat, 'Free seat 2, ' + name);
    const modal = host.getByRole('alertdialog', { name: 'Free seat 2?' });
    const cancel = button(modal, 'Cancel');
    const confirm = button(modal, 'Confirm');
    // Navigate away without clearing the tab's saved ticket for this game.
    const disconnect = () => away.goto('about:blank');
    await disconnect();
    await free.waitFor();
    assert.match(await seat.innerText(), /offline/i);
    assert.equal(await button(ready, /free seat/i).count(), 0);
    assert.equal(await button(host, /waiting for reconnect/i).isDisabled(), true);
    assert.equal(await button(host, /free seat/i).count(), 1);
    const viewports = [compact, { width: 568, height: 320 }, { width: 1280, height: 720 }];
    for (const size of viewports) {
      await host.setViewportSize(size);
      await host.waitForFunction((w) => innerWidth === w, size.width);
      await free.scrollIntoViewIfNeeded();
      assert.ok(await seat.evaluate((row) => row.scrollWidth <= row.clientWidth + 1));
      await shot(host, 'reserved-' + size.width);
      await free.tap();
      await modal.waitFor();
      assert.ok(await cancel.evaluate((b) => b.matches(':focus')));
      assert.ok((await modal.innerText()).includes(name));
      assert.ok(
        await modal.evaluate((dialog) => {
          const b = dialog.getBoundingClientRect();
          return (
            b.left >= 0 &&
            b.right <= innerWidth &&
            b.top >= 0 &&
            b.bottom <= innerHeight &&
            dialog.scrollWidth <= dialog.clientWidth + 1 &&
            dialog.scrollHeight <= dialog.clientHeight + 1
          );
        }),
      );
      await shot(host, 'release-confirm-' + size.width);
      if (size.width === 320) await host.keyboard.press('Escape');
      else if (size.width === 568) await press(host, 1);
      else await cancel.tap();
      await modal.waitFor({ state: 'hidden' });
      assert.equal(lobby.players.size, 3);
    }
    console.log(
      '✓ Touch, keyboard and controller can cancel freeing one of two identically named pilots',
    );
    await free.click();
    await modal.waitFor();
    await away.goto(url);
    await away.locator('.lobby-code').waitFor();
    await modal.waitFor({ state: 'hidden' });
    assert.equal(await free.count(), 0);
    assert.equal(lobby.players.size, 3);
    const id = [...lobby.players].find(([, p]) => p.slot === 1)[0];
    await disconnect();
    await free.waitFor();
    await free.focus();
    await press(host, 0);
    await modal.waitFor();
    await press(host, 15);
    assert.ok(await confirm.evaluate((b) => b.matches(':focus')));
    await press(host, 0);
    await seat.waitFor({ state: 'detached' });
    assert.equal(lobby.players.has(id), false);
    assert.equal(lobby.players.size, 2);
    assert.ok(await button(host, /start run/i).isEnabled());
    await away.goto(url);
    await away
      .getByText(/This seat has expired/i)
      .first()
      .waitFor();
    const replacement = await open('Nova', options);
    await seat.getByText('Nova', { exact: true }).waitFor();
    assert.equal([...lobby.players.values()].find((p) => p.slot === 2).name, name);
    await button(replacement, /ready up/i).click();
    await button(host, /start run/i).click();
    await Promise.all(
      [host, ready, replacement].map((p) => p.locator('.proto-card').first().waitFor()),
    );
    console.log(
      '✓ Returning cancelled the stale confirmation. A new reservation was freed, refilled and launched',
    );
  },
  { release: true },
);
