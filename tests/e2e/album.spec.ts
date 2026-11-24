import { expect, type Page, test } from '@playwright/test';
import { STICKER_PAGES, STICKERS, stickerOf, stickersOf } from '../../src/content/stickers';
import {
  freeze,
  hush,
  learningOn,
  openGame,
  play,
  SCRATCH,
  settled,
  shadowsOnThePage,
  shot,
  spellCard,
  stickerBook,
  stickerChip,
  stickerPlace,
  stickersHad,
  stickersShown,
  watchStickers,
  worldRuns,
} from './helpers';

const TOTAL = STICKERS.length;
const named = (id: string): string => stickerOf(id)!.name;
const chipName = (count: number): string => `Open my Sticker Book. ${count} of ${TOTAL} stickers.`;

/** How far a swipe goes along the page, in pixels. The book turns for 56 and more. */
const SWIPE = 60;

async function playing(page: Page): Promise<void> {
  await openGame(page);
  await watchStickers(page);
  await play(page);
  await page.locator('.title').waitFor({ state: 'hidden' });
  await freeze(page);
  await hush(page);
}

/** Waits for the sticker that came up first to have gone to the book. */
async function welcomed(page: Page): Promise<void> {
  await expect(stickerChip(page)).toHaveAccessibleName(chipName(1), { timeout: 30_000 });
  await expect(page.locator('.sticker-toast')).toHaveCount(0);
}

const openStickers = async (page: Page): Promise<void> => {
  await stickerChip(page).click();
  await expect(stickerBook(page)).toBeVisible();
  // The sheet rises into place, and a tap on it before it has is a tap on something that moves.
  await settled(page);
};

const note = (page: Page, name: string): Promise<void> => page.evaluate((n) => window.__ua!.album.note(n), name);

test.describe('a new sticker', () => {
  test('welcomes a new player, and flies to the button, which counts it when it lands', async ({ page }) => {
    await playing(page);
    await welcomed(page);
    expect((await stickersShown(page)).names).toEqual([named('hello')]);
    expect((await stickersShown(page)).flights, 'the sticker flew to the button').toBeGreaterThan(0);
    expect(await stickersHad(page)).toBe(1);
  });

  test('comes up when the player does something, and a tap goes through it to the world', async ({ page }) => {
    await playing(page);
    await welcomed(page);
    await note(page, 'swim');
    await expect(page.locator('.sticker-toast')).toContainText(named('swim'));
    await expect(page.locator('.sticker-toast')).toHaveCSS('pointer-events', 'none');
    await expect(stickerChip(page)).toHaveAccessibleName(chipName(1));
    await expect(stickerChip(page)).toHaveAccessibleName(chipName(2), { timeout: 30_000 });
  });

  test('waits for a game to be over, and then comes up', async ({ page }) => {
    await playing(page);
    await welcomed(page);
    await page.evaluate(() => window.__ua!.wonders.open({ game: 'sparkle-sky', at: { x: 400, y: 200 } }));
    await expect.poll(() => page.evaluate(() => window.__ua!.wonders.isOpen)).toBe(true);
    await note(page, 'swim');
    await page.waitForTimeout(1500);
    expect((await stickersShown(page)).names, 'not while the game has the screen').toEqual([named('hello')]);
    await page.evaluate(() => window.__ua!.wonders.close());
    await expect.poll(() => page.evaluate(() => window.__ua!.wonders.isOpen)).toBe(false);
    await expect(stickerChip(page)).toHaveAccessibleName(chipName(2), { timeout: 30_000 });
    expect((await stickersShown(page)).names).toEqual([named('hello'), named('swim')]);
  });

  test('waits from the tap that is to open a game, while the toy is still reacting, and not from when the picture opens', async ({
    page,
  }) => {
    await playing(page);
    await welcomed(page);
    // A toy that has been tapped reacts for a moment, and the game opens from it. A sticker that the
    // tap earns comes in that moment, and used to come up over the game as it opened.
    await page.evaluate(() => window.__ua!.wonders.openAfter(1500, { game: 'sparkle-sky', at: { x: 400, y: 200 } }));
    expect(await page.evaluate(() => window.__ua!.wonders.isOpen), 'the picture has not begun to open').toBe(false);
    await note(page, 'swim');
    await page.waitForTimeout(1000);
    await expect(page.locator('.sticker-toast'), 'not while the toy reacts').toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.__ua!.wonders.isOpen)).toBe(true);
    await page.waitForTimeout(2500);
    expect((await stickersShown(page)).names, 'and not while the game has the screen').toEqual([named('hello')]);
    await page.evaluate(() => window.__ua!.wonders.close());
    await expect.poll(() => page.evaluate(() => window.__ua!.wonders.isOpen)).toBe(false);
    await expect(stickerChip(page)).toHaveAccessibleName(chipName(2), { timeout: 30_000 });
    expect((await stickersShown(page)).names).toEqual([named('hello'), named('swim')]);
  });

  test('waits for the card that the same tap asks for, and comes when the card is closed', async ({ page }) => {
    await playing(page);
    await welcomed(page);
    await learningOn(page);
    // A friend that is tapped asks for her name a moment later, and a sticker that the tap earns used
    // to come up in that moment and sit over the card as it opened, with its chime before the word.
    await page.evaluate(() => window.__ua!.lessons.touched('unicorn.wildstar', () => ({ x: 400, y: 200 })));
    expect(await page.evaluate(() => window.__ua!.lessons.coming), 'the card is on its way').toBe(true);
    await note(page, 'swim');
    await page.waitForTimeout(500);
    await expect(page.locator('.sticker-toast'), 'not while the card is on its way').toHaveCount(0);
    await expect(spellCard(page)).toBeVisible();
    await page.waitForTimeout(2500);
    expect((await stickersShown(page)).names, 'and not while the card is up').toEqual([named('hello')]);
    await page.locator('[data-content-id="learning.card.close"]').click();
    await expect(spellCard(page)).toHaveCount(0);
    await expect(stickerChip(page)).toHaveAccessibleName(chipName(2), { timeout: 30_000 });
    expect((await stickersShown(page)).names).toEqual([named('hello'), named('swim')]);
  });

  test('comes one at a time when several come together, and the count goes up as each lands', async ({ page }) => {
    await playing(page);
    await welcomed(page);
    await note(page, 'swim');
    await note(page, 'presents');
    await note(page, 'castle-grand');
    await expect(stickerChip(page)).toHaveAccessibleName(chipName(1));
    await expect(stickerChip(page)).toHaveAccessibleName(chipName(4), { timeout: 40_000 });
    const seen = await stickersShown(page);
    expect(seen.names).toEqual([named('hello'), named('swim'), named('present'), named('castle')]);
    expect(seen.most, 'never two at once').toBe(1);
  });

  test('stays still and fades with fewer effects, and the button counts it', async ({ page }) => {
    await openGame(page);
    await page.evaluate(() => window.__ua!.settings.update({ reducedEffects: true }));
    await watchStickers(page);
    await play(page);
    await page.locator('.title').waitFor({ state: 'hidden' });
    await freeze(page);
    await welcomed(page);
    const seen = await stickersShown(page);
    expect(seen.names).toEqual([named('hello')]);
    expect(seen.calm).toEqual([true]);
    expect(seen.flights, 'nothing flew').toBe(0);
  });
});

test.describe('the Sticker Book', () => {
  test.setTimeout(180_000);

  test('opens from the button in the corner, rests the world, and closes with Escape', async ({ page }) => {
    await playing(page);
    await welcomed(page);
    await expect(stickerChip(page)).toBeVisible();
    await openStickers(page);
    expect(await worldRuns(page), 'the world rests while the book is open').toBe(false);
    await expect(page.locator('.book-tab')).toHaveCount(STICKER_PAGES.length);
    await expect(page.locator('.book-total')).toContainText(`1/${TOTAL}`);
    await expect(stickerPlace(page, 'hello')).toHaveAttribute('data-found', 'true');
    await expect(stickerPlace(page, 'herd')).toHaveAttribute('data-found', 'false');
    await shot(page, `${SCRATCH}/stickers-friends.png`);
    await page.keyboard.press('Escape');
    await expect(stickerBook(page)).toHaveCount(0);
    expect(await worldRuns(page)).toBe(true);
  });

  test('opens on the page of the newest sticker, and says which stickers are new', async ({ page }) => {
    await playing(page);
    await welcomed(page);
    await note(page, 'swim');
    await expect(stickerChip(page)).toHaveAccessibleName(chipName(2), { timeout: 30_000 });
    await openStickers(page);
    await expect(page.locator('.book-tab[aria-selected="true"]')).toHaveAttribute('data-page', 'seaside');
    await expect(stickerPlace(page, 'swim')).toHaveAttribute('data-newest', 'true');
    await page.keyboard.press('Escape');
    await openStickers(page);
    await expect(stickerPlace(page, 'swim'), 'the book has shown it, so it is not new now').toHaveAttribute(
      'data-newest',
      'false',
    );
  });

  test('turns by its tabs, the arrow keys, and a swipe along the page', async ({ page }) => {
    await playing(page);
    await welcomed(page);
    await openStickers(page);
    const title = page.locator('.book-page-title');
    const first = STICKER_PAGES[0]!;
    const second = STICKER_PAGES[1]!;
    await expect(title).toHaveText(first.title);
    await page.locator(`.book-tab[data-page="${second.id}"]`).click();
    await expect(title).toHaveText(second.title);
    await expect(page.locator('.book-grid .book-word')).toHaveCount(stickersOf(second.id).length);
    await page.keyboard.press('ArrowLeft');
    await expect(title).toHaveText(first.title);
    await page.keyboard.press('ArrowLeft');
    await expect(title, 'goes round to the last page').toHaveText(STICKER_PAGES.at(-1)!.title);
    await page.keyboard.press('Home');
    await expect(title).toHaveText(first.title);
    const box = (await page.locator('.book-page').boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width * 0.7, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.7 - SWIPE, y, { steps: 4 });
    await page.mouse.up();
    await expect(title, 'a swipe to the left turns to the next page').toHaveText(second.title);
  });

  test('says what a sticker is for when the player touches it, and how far they are', async ({ page }) => {
    await playing(page);
    await welcomed(page);
    await page.evaluate(() => window.__ua!.albumModel.set({ v: 1, counts: { 'cast:light': 4 }, got: {} }));
    await openStickers(page);
    const noteLine = page.locator('.sticker-note');
    await expect(noteLine, 'with none touched, what comes next').toContainText('Next sticker');
    await page.locator('.book-tab[data-page="magic"]').click();
    await stickerPlace(page, 'magic-light').getByRole('button').click();
    await expect(noteLine).toContainText(stickerOf('magic-light')!.hint);
    await expect(noteLine).toContainText('4 of 10');
    await expect(stickerPlace(page, 'magic-light')).toHaveAttribute('data-picked', 'true');
    await page.locator('.book-tab[data-page="friends"]').click();
    await stickerPlace(page, 'hello').getByRole('button').click();
    await expect(noteLine).toContainText(named('hello'));
    await expect(noteLine).toContainText(stickerOf('hello')!.hint);
  });

  test('shows a sticker still to come as a shadow in the colour of its picture, with a bar for how far the player is', async ({
    page,
  }) => {
    await playing(page);
    await welcomed(page);
    await openStickers(page);
    const shadows = await shadowsOnThePage(page);
    expect(shadows.length, 'the friends still to meet are waiting').toBe(stickersOf('friends').length - 1);
    expect(shadows.map((s) => s.shade)).toEqual(shadows.map(() => 'cast'));
    for (const { rgb } of shadows) expect(Math.max(...rgb), `rgb(${rgb}) is dark`).toBeLessThan(170);
    const colours = new Set(shadows.map(({ rgb }) => rgb.map((c) => Math.round(c / 40)).join()));
    expect(colours.size, 'the shadows are of the colours of their pictures, not one colour').toBeGreaterThanOrEqual(2);

    const herd = stickerPlace(page, 'herd');
    await expect(herd.locator('.sticker-caption'), 'no number is written on the card').toHaveText('');
    expect(await herd.locator('.sticker-bar i').getAttribute('style')).toMatch(/^width:16\.6+\d*%$/);
    await expect(herd.getByRole('button'), 'the number is said aloud').toHaveAccessibleName(/1 of 6\.$/);
    await shot(page, `${SCRATCH}/stickers-shadows.png`);
  });

  test('says the word on a sticker when the player touches it, with the voice on', async ({ page }) => {
    await playing(page);
    await welcomed(page);
    await learningOn(page, { say: true });
    await openStickers(page);
    const before = await page.evaluate(() => window.__ua!.voice.heard.length);
    await stickerPlace(page, 'hello').getByRole('button').click();
    await expect
      .poll(() => page.evaluate(() => window.__ua!.voice.heard.length), { message: 'a clip was started' })
      .toBeGreaterThan(before);
  });

  test('never says that anything is lost or missing, and has a way out at every moment', async ({ page }) => {
    await playing(page);
    await welcomed(page);
    await openStickers(page);
    for (const { id } of STICKER_PAGES) {
      await page.locator(`.book-tab[data-page="${id}"]`).click();
      const text = (await stickerBook(page).innerText()) + (await stickerBook(page).getAttribute('aria-label'));
      expect(text, id).not.toMatch(/\b(lost|missing|locked|wrong|failed|incorrect)\b/i);
      await expect(page.getByRole('button', { name: 'Close the Sticker Book' })).toBeVisible();
    }
    await page.getByRole('button', { name: 'Close the Sticker Book' }).click();
    await expect(stickerBook(page)).toHaveCount(0);
  });
});

/**
 * The screens the Sticker Book is looked at on. A name is tightest on the narrow ones, and a page
 * of them, one after another, is the longest on the small ones.
 */
const SCREENS = [
  { name: 'phone-small', width: 568, height: 320 },
  { name: 'phone', width: 915, height: 412 },
  { name: 'phone-tall', width: 390, height: 844 },
  { name: 'phone-narrow', width: 360, height: 640 },
  { name: 'phone-se', width: 320, height: 568 },
  { name: 'fold-narrow', width: 280, height: 653 },
  { name: 'tablet', width: 1024, height: 768 },
] as const;

/** Every sticker there is, earned: a page full of the longest names. */
const EVERY_STICKER = Object.fromEntries(STICKERS.map((s) => [s.id, 20_000]));

/**
 * Everything wrong with how the page of the Sticker Book that is open sits on the screen, as
 * sentences. A book that is right says nothing: the sheet is on the screen, a page that cannot show
 * every sticker scrolls to the ones it cannot, every card is whole across the page, a card is big
 * enough to tap and clear of the others, and every name is whole, in two lines at the most, and
 * drawn at 12px or more.
 */
const wrongWithTheStickers = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const wrong: string[] = [];
    const rect = (el: Element): DOMRect => el.getBoundingClientRect();
    const sheet = rect(document.querySelector('.book-sheet')!);
    if (sheet.left < -0.5 || sheet.top < -0.5 || sheet.right > innerWidth + 0.5 || sheet.bottom > innerHeight + 0.5)
      wrong.push(`the sheet is off the screen on ${innerWidth}x${innerHeight}`);
    const grid = document.querySelector<HTMLElement>('.book-grid')!;
    const room = rect(grid);
    const places = [...grid.querySelectorAll<HTMLElement>('.book-word')];
    const cards = places.map((place) => ({
      id: place.dataset.sticker!,
      card: rect(place.querySelector('.book-card')!),
      place,
    }));
    for (const { id, card, place } of cards) {
      if (card.left < room.left - 1 || card.right > room.right + 1)
        wrong.push(`${id}: its card is not whole across the page`);
      if (card.width < 44 || card.height < 44) wrong.push(`${id}: its card is too small to tap`);
      if (card.height > grid.clientHeight + 1)
        wrong.push(`${id}: its card is taller than the page, so it can never be seen whole`);
      const caption = place.querySelector<HTMLElement>('.sticker-caption')!;
      const name = caption.textContent;
      if (caption.scrollWidth > caption.clientWidth + 1)
        wrong.push(`${id}: "${name}" is wider than its room by ${caption.scrollWidth - caption.clientWidth}px`);
      if (caption.scrollHeight > caption.clientHeight + 1) wrong.push(`${id}: "${name}" is more than two lines`);
      if (name && parseFloat(getComputedStyle(caption).fontSize) < 11.99)
        wrong.push(`${id}: "${name}" is drawn smaller than 12px`);
    }
    for (const [i, a] of cards.entries()) {
      for (const b of cards.slice(i + 1)) {
        const across = Math.min(a.card.right, b.card.right) - Math.max(a.card.left, b.card.left);
        const down = Math.min(a.card.bottom, b.card.bottom) - Math.max(a.card.top, b.card.top);
        if (across > 1 && down > 1) wrong.push(`${a.id} and ${b.id} are on top of each other`);
      }
    }
    return wrong;
  });

test.describe('how the Sticker Book looks', () => {
  test.setTimeout(300_000);

  for (const screen of SCREENS) {
    test(`on a ${screen.name} screen, every page of stickers all earned has every name whole`, async ({ page }) => {
      await page.setViewportSize({ width: screen.width, height: screen.height });
      await playing(page);
      await welcomed(page);
      await page.evaluate((got) => window.__ua!.albumModel.set({ v: 1, counts: {}, got }), EVERY_STICKER);
      await openStickers(page);
      for (const [i, tab] of (await stickerBook(page).getByRole('tab').all()).entries()) {
        await tab.click();
        await settled(page);
        expect(await wrongWithTheStickers(page), `${screen.name}, page ${i}, every sticker earned`).toEqual([]);
        await shot(page, `${SCRATCH}/stickers-${screen.name}-full-${i}.png`);
      }
    });
  }
});

test.describe('what the device keeps', () => {
  test.setTimeout(180_000);

  test('keeps the stickers for the next visit, and says nothing about them again', async ({ page }) => {
    await playing(page);
    await welcomed(page);
    await note(page, 'swim');
    await expect(stickerChip(page)).toHaveAccessibleName(chipName(2), { timeout: 30_000 });
    await page.evaluate(() => window.__ua!.albumModel.flush());
    await page.goto('/?test&keep');
    await page.waitForFunction(() => window.__ua !== undefined, undefined, { polling: 250, timeout: 120_000 });
    await page.getByRole('button', { name: 'Play' }).waitFor();
    expect(await stickersHad(page)).toBe(2);
    await watchStickers(page);
    await play(page);
    await expect(stickerChip(page)).toHaveAccessibleName(chipName(2));
    await page.waitForTimeout(3000);
    expect((await stickersShown(page)).names, 'nothing is announced twice').toEqual([]);
    expect(await page.evaluate(() => Object.keys(window.__ua!.albumModel.get().got).sort())).toEqual(['hello', 'swim']);
  });

  test('looking around keeps nothing', async ({ page }) => {
    await openGame(page, 'incognito');
    await play(page);
    await expect.poll(() => stickersHad(page), { message: 'the first sticker is in the book on the screen' }).toBe(1);
    await page.evaluate(() => window.__ua!.albumModel.flush());
    expect(await page.evaluate(() => window.__ua!.store!.album()), 'nothing is on the device').toBeUndefined();
  });
});
