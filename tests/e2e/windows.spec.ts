import { expect, type Page, test } from '@playwright/test';
import { BOOT_MS, befriendLeaf, freeze, openGame, play, seedBook } from './helpers';

/**
 * What the device keeps for the player when the page goes away or a second window is open. The
 * saved world is the one thing two windows share, and a window that saves over what the other kept
 * would take a friend away. A word or a sticker is kept the moment it is earned, so a page that is
 * reloaded a moment later still has it.
 */

const booted = (page: Page) =>
  page.waitForFunction(() => window.__ua !== undefined, undefined, { polling: 250, timeout: BOOT_MS });

/** Who the world on the device says is in the herd. */
const kept = (page: Page) => page.evaluate(async () => (await window.__ua!.store!.current())?.save.recruited ?? null);

const flushed = (page: Page) => page.evaluate(() => window.__ua!.saves.flush(window.__ua!.controller.world));

test.describe('what is kept', () => {
  test.setTimeout(480_000);

  test('a word and a sticker that were earned a moment ago are still there after a reload', async ({ page }) => {
    await openGame(page, 'kept');
    await seedBook(page, { cat: {} });
    await page.evaluate(() => window.__ua!.albumModel.set({ v: 1, counts: {}, got: { hello: 20_400 } }));
    // The page goes a fifth of a second after. A write that waited to see whether more was coming
    // would not have happened yet.
    await page.waitForTimeout(200);
    await page.reload();
    await booted(page);
    expect(await page.evaluate(() => Object.keys(window.__ua!.learner.get().words))).toEqual(['cat']);
    // A word earns a sticker of its own, so the one set here is among them and not the only one.
    expect(await page.evaluate(() => Object.keys(window.__ua!.albumModel.get().got))).toContain('hello');
  });

  test('a window that was left behind rests instead of taking away what the other one kept, and carries on from it when asked', async ({
    page,
    context,
  }) => {
    await openGame(page, 'kept');
    await play(page);
    await freeze(page);
    await flushed(page);
    expect(await kept(page)).toEqual(['wildstar']);

    // A second window of the game opens on the same device, and she makes a friend there.
    const other = await context.newPage();
    await openGame(other, 'kept');
    await play(other);
    await freeze(other);
    await befriendLeaf(other);
    await flushed(other);
    expect(await kept(other)).toEqual(['wildstar', 'leaf']);

    // The first window has not heard. Its next save would take Leaf away, so it stops, and says so.
    await flushed(page);
    const resting = page.getByRole('dialog', { name: /open in another window/ });
    await expect(resting).toBeVisible();
    await expect(resting.getByRole('button', { name: 'Play here' })).toBeFocused();
    expect(await kept(other), 'the friend is still on the device').toEqual(['wildstar', 'leaf']);
    await expect(page.getByRole('button', { name: 'Parent controls' })).toHaveAttribute('data-attention', 'true');

    // Nothing in the game under the screen takes a tap or a key, and nothing it does is written.
    await page.mouse.click(60, 60);
    await page.keyboard.press('ArrowRight');
    await flushed(page);
    expect(await kept(other)).toEqual(['wildstar', 'leaf']);

    // Play here begins again from what the other window kept.
    const reloaded = page.waitForEvent('load');
    await resting.getByRole('button', { name: 'Play here' }).click();
    await reloaded;
    await booted(page);
    expect(await page.evaluate(() => window.__ua!.controller.world.persistent.recruited)).toEqual(['wildstar', 'leaf']);
    await expect(page.getByRole('dialog', { name: /open in another window/ })).toHaveCount(0);
  });
});
