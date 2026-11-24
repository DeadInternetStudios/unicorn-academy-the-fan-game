import { expect, type Page, test } from '@playwright/test';
import { ISLAND_PINS, PALACE_SPOTS } from '../../src/content/world-map';
import { freeze, mapId, openGame, play, SCRATCH, shot, step } from './helpers';

/** A phone held sideways, and one held upright: the two shapes the map is drawn for. */
const SIDEWAYS = { width: 863, height: 360 };
const UPRIGHT = { width: 390, height: 780 };

/** Phones held sideways from a small old one to a big new one, then a tablet and two laptops. */
const SIDEWAYS_SIZES = [
  { width: 568, height: 320 },
  { width: 640, height: 360 },
  { width: 740, height: 360 },
  { width: 844, height: 390 },
  { width: 915, height: 412 },
  { width: 800, height: 600 },
  { width: 1024, height: 600 },
  { width: 1024, height: 768 },
  { width: 1180, height: 820 },
  { width: 1280, height: 720 },
];

const mapButton = (page: Page) => page.getByRole('button', { name: 'Map', exact: true });
const theMap = (page: Page) => page.getByRole('dialog', { name: 'Map of the island' });

async function begin(page: Page, size: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(size);
  await openGame(page);
  await play(page);
  await freeze(page);
  await step(page, 0.5);
}

/** A place's button, named the way a screen reader reads it. */
const placeButton = (page: Page, spot: { label: string; opens?: string }) =>
  theMap(page).getByRole('button', { name: spot.opens ? `${spot.label}, its rooms` : spot.label, exact: true });

/** Waits for a change of place to finish, which takes the real clock: it fades and fetches. */
async function arrives(page: Page, map: string): Promise<void> {
  await page.waitForFunction(
    (id) => window.__ua!.controller.world.map.id === id && window.__ua!.controller.phase === 'playing',
    map,
    { polling: 200, timeout: 30_000 },
  );
  await step(page, 1.5);
}

/**
 * What is wrong with the pictures and names on the island, as a list that is empty when nothing is.
 * A picture or a name must not cover another, the heading, or the close button, and each must be
 * whole inside the island's frame.
 */
const wrongWithThePins = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    interface Box {
      l: number;
      t: number;
      r: number;
      b: number;
    }
    const boxOf = (el: Element): Box => {
      const r = el.getBoundingClientRect();
      return { l: r.left, t: r.top, r: r.right, b: r.bottom };
    };
    const covers = (a: Box, b: Box): boolean =>
      Math.min(a.r, b.r) - Math.max(a.l, b.l) > 2 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 2;
    const frame = boxOf(document.querySelector('.wm-stage')!);
    const title = boxOf(document.querySelector('.wm-title')!);
    const shut = boxOf(document.querySelector('.wm-shut')!);
    const parts = [...document.querySelectorAll<HTMLElement>('.wm-pin')].flatMap((pin) => [
      { name: `${pin.dataset.spot}'s picture`, pin, box: boxOf(pin.querySelector('.wm-disc')!) },
      { name: `${pin.dataset.spot}'s name`, pin, box: boxOf(pin.querySelector('.wm-name')!) },
    ]);
    const wrong: string[] = [];
    parts.forEach((a, i) => {
      // The frame has a border of 4px, and what is past its inner edge is cut off.
      if (a.box.l < frame.l + 4 || a.box.t < frame.t + 4 || a.box.r > frame.r - 4 || a.box.b > frame.b - 4)
        wrong.push(`${a.name} is cut off by the frame`);
      if (covers(a.box, title)) wrong.push(`${a.name} is under the heading`);
      if (covers(a.box, shut)) wrong.push(`${a.name} is under the close button`);
      for (const b of parts.slice(i + 1))
        if (a.pin !== b.pin && covers(a.box, b.box)) wrong.push(`${a.name} and ${b.name} are on top of each other`);
    });
    const smallest = Math.min(
      ...[...document.querySelectorAll<HTMLElement>('.wm-name')].map((n) =>
        Number.parseFloat(getComputedStyle(n).fontSize),
      ),
    );
    if (smallest < 12) wrong.push(`a name is ${smallest}px, which is too small to read`);
    return wrong;
  });

/** Waits for the map to finish coming in and for the page to lay itself out at the size it has. */
const settled = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        const check = (): void => {
          const map = document.querySelector('.worldmap');
          if (map?.getAnimations().every((a) => a.playState === 'finished'))
            requestAnimationFrame(() => requestAnimationFrame(() => done()));
          else requestAnimationFrame(check);
        };
        check();
      }),
  );

/** Opens the map the way a child does, with a finger on the button on the screen. */
async function openMap(page: Page): Promise<void> {
  await mapButton(page).click();
  await expect(theMap(page)).toBeVisible();
}

test.describe('the map of the island', () => {
  test('opens from the screen, shows every place inside its picture, and takes the child to the beach', async ({
    page,
  }) => {
    await begin(page, SIDEWAYS);
    await openMap(page);
    const box = (await theMap(page).boundingBox())!;
    for (const pin of ISLAND_PINS) {
      const button = placeButton(page, pin);
      await expect(button, pin.label).toBeVisible();
      const at = (await button.boundingBox())!;
      expect(at.x, `${pin.label} left`).toBeGreaterThanOrEqual(box.x - 1);
      expect(at.y, `${pin.label} top`).toBeGreaterThanOrEqual(box.y - 1);
      expect(at.x + at.width, `${pin.label} right`).toBeLessThanOrEqual(box.x + box.width + 1);
      expect(at.y + at.height, `${pin.label} bottom`).toBeLessThanOrEqual(box.y + box.height + 1);
      expect(Math.min(at.width, at.height), `${pin.label} is big enough to hit`).toBeGreaterThanOrEqual(36);
    }
    await shot(page, `${SCRATCH}/world-map-island.png`);

    await theMap(page).getByRole('button', { name: 'Beach' }).click();
    await expect(theMap(page)).toHaveCount(0);
    await arrives(page, 'beach');
    expect(await page.evaluate(() => window.__ua!.invariants())).toEqual([]);
    // The world is awake again: she can be sent walking and the clock moves.
    const before = await page.evaluate(() => window.__ua!.controller.world.time);
    await step(page, 1);
    expect(await page.evaluate(() => window.__ua!.controller.world.time)).toBeGreaterThan(before);
  });

  test('keeps every place and its name clear of the rest at every size of phone held sideways', async ({ page }) => {
    await begin(page, SIDEWAYS);
    await openMap(page);
    for (const size of SIDEWAYS_SIZES) {
      await page.setViewportSize(size);
      await settled(page);
      expect(await wrongWithThePins(page), `${size.width} by ${size.height}`).toEqual([]);
    }
  });

  test('keeps the palace to one pin that opens its rooms, and a room is one tap away', async ({ page }) => {
    await begin(page, SIDEWAYS);
    await openMap(page);
    await placeButton(page, { label: 'Palace', opens: 'palace' }).click();
    for (const room of PALACE_SPOTS) {
      await expect(theMap(page).getByRole('button', { name: room.label }), room.label).toBeVisible();
    }
    await shot(page, `${SCRATCH}/world-map-palace.png`);
    await theMap(page).getByRole('button', { name: 'Back to the island' }).click();
    await expect(theMap(page).getByRole('button', { name: 'Forest' })).toBeVisible();
    await placeButton(page, { label: 'Palace', opens: 'palace' }).click();
    await theMap(page).getByRole('button', { name: 'Library' }).click();
    await arrives(page, 'palace-library');
  });

  test('shuts with the close button, with Escape and with a tap on the dark, and gives the game back each time', async ({
    page,
  }) => {
    await begin(page, SIDEWAYS);
    const start = await mapId(page);
    await openMap(page);
    await theMap(page).getByRole('button', { name: 'Close the map' }).click();
    await expect(theMap(page)).toHaveCount(0);
    await openMap(page);
    await page.keyboard.press('Escape');
    await expect(theMap(page)).toHaveCount(0);
    await openMap(page);
    await page.mouse.click(2, 2);
    await expect(theMap(page)).toHaveCount(0);
    expect(await mapId(page)).toBe(start);
    await expect(mapButton(page)).toBeFocused();
  });

  test('is a grid of buttons that fit a phone held upright, and a finger can reach every one', async ({ page }) => {
    await begin(page, UPRIGHT);
    await openMap(page);
    const box = (await theMap(page).boundingBox())!;
    const heading = (await theMap(page).getByRole('heading').boundingBox())!;
    for (const pin of ISLAND_PINS) {
      const button = placeButton(page, pin);
      await button.scrollIntoViewIfNeeded();
      const at = (await button.boundingBox())!;
      expect(at.x, `${pin.label} left`).toBeGreaterThanOrEqual(box.x - 1);
      expect(at.x + at.width, `${pin.label} right`).toBeLessThanOrEqual(box.x + box.width + 1);
      expect(at.y, `${pin.label} is under the heading`).toBeGreaterThanOrEqual(heading.y + heading.height - 1);
      expect(at.y + at.height, `${pin.label} is below the screen`).toBeLessThanOrEqual(box.y + box.height + 1);
      expect(Math.min(at.width, at.height), `${pin.label} is big enough to hit`).toBeGreaterThanOrEqual(44);
    }
    await shot(page, `${SCRATCH}/world-map-upright.png`);
  });

  test('opens upright with the place the herd is at in view, however far down the list it is', async ({ page }) => {
    await begin(page, UPRIGHT);
    await page.evaluate(() => window.__ua!.controller.travel({ mapId: 'witch-hut', spawnId: 'from-cave' }));
    await arrives(page, 'witch-hut');
    await openMap(page);
    const here = theMap(page).locator('.wm-spot[data-here="true"]');
    await expect(here).toBeVisible();
    await expect(here).toBeFocused();
    const box = (await theMap(page).boundingBox())!;
    const at = (await here.boundingBox())!;
    expect(at.y, 'it is not above the screen').toBeGreaterThanOrEqual(box.y);
    expect(at.y + at.height, 'it is not below the screen').toBeLessThanOrEqual(box.y + box.height + 1);
  });

  test('keeps the rooms of the palace out from under the heading and the buttons on a small screen of either shape', async ({
    page,
  }) => {
    await begin(page, SIDEWAYS);
    await openMap(page);
    await placeButton(page, { label: 'Palace', opens: 'palace' }).click();
    for (const size of [UPRIGHT, SIDEWAYS, { width: 568, height: 320 }]) {
      await page.setViewportSize(size);
      await settled(page);
      const covered = await page.evaluate(() => {
        const boxOf = (el: Element) => el.getBoundingClientRect();
        const over = (a: DOMRect, b: DOMRect): boolean =>
          Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
          Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2;
        const above = ['.wm-title', '.wm-back', '.wm-shut'].map((q) => [q, boxOf(document.querySelector(q)!)] as const);
        const wrong: string[] = [];
        for (const room of document.querySelectorAll('.wm-rooms .wm-spot')) {
          room.scrollIntoView({ block: 'nearest' });
          for (const [name, box] of above)
            if (over(boxOf(room), box)) wrong.push(`${room.textContent} is under ${name}`);
        }
        return wrong;
      });
      expect(covered, `${size.width} by ${size.height}`).toEqual([]);
    }
  });

  test('goes to every place on it and every room of the palace, and each one is a whole world', async ({ page }) => {
    test.setTimeout(600_000);
    await begin(page, SIDEWAYS);
    const spots = [...ISLAND_PINS.filter((p) => !p.opens), ...PALACE_SPOTS];
    for (const spot of spots) {
      await openMap(page);
      if (PALACE_SPOTS.includes(spot as (typeof PALACE_SPOTS)[number]))
        await placeButton(page, { label: 'Palace', opens: 'palace' }).click();
      await theMap(page).getByRole('button', { name: spot.label, exact: true }).click();
      await arrives(page, spot.to.mapId);
      expect(await page.evaluate(() => window.__ua!.invariants()), spot.label).toEqual([]);
    }
  });
});
