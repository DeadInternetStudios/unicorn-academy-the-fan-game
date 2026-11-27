import { expect, type Page, test } from '@playwright/test';
import { fingerOn, inThePlayground, SCRATCH, shot, standBeside, step, stepUntil, tapWorld } from './helpers';

/** What a phone held sideways shows, the screen everything here is for. */
const PHONE = { width: 863, height: 360 };
const SLIDE = 'playground/slide-1';

interface RideView {
  readonly runner: { x: number; vx: number; grounded: boolean };
  readonly place: 'ride' | 'finale' | 'lagoon';
  /**
   * Which part of the way the finale is on, or null while she is still running along the rainbow.
   */
  readonly part: 'run' | 'loop' | 'ramp' | 'air' | 'water' | null;
}

const where = (page: Page): Promise<string> => page.evaluate(() => window.__ua!.wonders.state.where);
const stateOf = (page: Page) => page.evaluate(() => window.__ua!.wonders.state);
/**
 * What the game inside the overlay says about itself. The fields are picked inside the page,
 * because a getter on a class does not cross from the page to the test and `part` is one.
 */
const ride = (page: Page): Promise<RideView> =>
  page.evaluate(() => {
    const game = window.__ua!.wonders.inside!.wonder as unknown as {
      inspect(): {
        runner: { x: number; vx: number; grounded: boolean };
        place: 'ride' | 'finale' | 'lagoon';
        pilot: { part: 'run' | 'loop' | 'ramp' | 'air' | 'water' } | null;
      };
    };
    const v = game.inspect();
    return {
      runner: { x: v.runner.x, vx: v.runner.vx, grounded: v.runner.grounded },
      place: v.place,
      part: v.pilot?.part ?? null,
    };
  });

async function openRide(page: Page): Promise<void> {
  await inThePlayground(page);
  await standBeside(page, SLIDE);
  await step(page, 2);
  await tapWorld(page, await fingerOn(page, SLIDE));
  await stepUntil(page, 'the game to start opening', () => window.__ua!.wonders.isOpen, 20);
  await expect.poll(() => where(page), { message: 'the picture opening', timeout: 20_000 }).toBe('open');
}

test.describe('the rainbow ride', () => {
  test('opens from the slide, runs along a rainbow, and a tap is a leap', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.setViewportSize(PHONE);
    await openRide(page);
    await expect(page.getByRole('dialog', { name: 'A ride down the rainbow' })).toBeVisible();
    await expect(page.locator('.wonder-star')).toHaveCount(5);
    await shot(page, `${SCRATCH}/ride-open.png`);

    // She is already running, along ground that is under her, and nothing she does can stop her.
    const a = await ride(page);
    expect(a.place).toBe('ride');
    await page.evaluate(() => window.__ua!.wonders.inside!.stage.step(1.5));
    const b = await ride(page);
    expect(b.runner.x, 'how far she has run in a second and a half').toBeGreaterThan(a.runner.x + 150);

    // A real tap on the screen is a leap: she is in the air a moment after it.
    await page.evaluate(() => window.__ua!.wonders.inside!.stage.step(0.4));
    await page.mouse.click(430, 160);
    await page.evaluate(() => window.__ua!.wonders.inside!.stage.step(0.2));
    expect((await ride(page)).runner.grounded, 'in the air after a tap').toBe(false);
    await shot(page, `${SCRATCH}/ride-leap.png`);

    await page.locator('.wonder-done').click();
    await expect.poll(() => page.evaluate(() => window.__ua!.wonders.isOpen), { timeout: 20_000 }).toBe(false);
    expect(await page.evaluate(() => window.__ua!.invariants())).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('gives her the loop, the leap across the sky and the pool, and then lets her play in it and ride again', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.setViewportSize(PHONE);
    await openRide(page);
    await page.evaluate(() => window.__ua!.wonders.inside!.wonder.celebrate());
    expect((await stateOf(page)).phase).toBe('finale');

    // The rainbow carries her on, through the hoops and the loop, up the ramp and into the air, in
    // this order.
    const seen: string[] = [];
    for (let i = 0; i < 120; i++) {
      await page.evaluate(() => window.__ua!.wonders.inside!.stage.step(0.25));
      const v = await ride(page);
      const mark = v.place === 'ride' ? 'ride' : v.place === 'lagoon' ? 'lagoon' : (v.part ?? 'finale');
      if (seen[seen.length - 1] !== mark) seen.push(mark);
      if (mark === 'lagoon') break;
    }
    // ("finale" with no part is only the instant between the handover and the rainbow taking her,
    // so it is not a part of the way.)
    expect(seen.filter((m) => m !== 'finale')).toEqual(['ride', 'run', 'loop', 'ramp', 'air', 'water', 'lagoon']);
    await expect.poll(async () => (await stateOf(page)).phase).toBe('after');
    await shot(page, `${SCRATCH}/ride-lagoon.png`);

    // In the pool a tap is a game too: it makes jewels jump, and the game goes on.
    await page.mouse.click(300, 285);
    await page.evaluate(() => window.__ua!.wonders.inside!.stage.step(0.4));
    await page.mouse.click(480, 80);
    await page.evaluate(() => window.__ua!.wonders.inside!.stage.step(0.4));
    expect((await stateOf(page)).phase).toBe('after');

    // Play again starts a new ride from the beginning, and does not remember the old one.
    const again = page.getByRole('button', { name: 'Play again' });
    await expect(again).toBeVisible();
    await expect(page.getByRole('button', { name: 'All done' })).toHaveCSS('opacity', '1');
    await again.click();
    await expect.poll(async () => (await stateOf(page)).phase).toBe('play');
    const fresh = await ride(page);
    expect(fresh.place).toBe('ride');
    expect(fresh.part).toBeNull();
    expect((await stateOf(page)).stars).toBe(0);
    await page.evaluate(() => window.__ua!.wonders.inside!.stage.step(2));
    expect((await ride(page)).runner.x).toBeGreaterThan(fresh.runner.x + 200);

    await page.locator('.wonder-done').click();
    await expect.poll(() => page.evaluate(() => window.__ua!.wonders.isOpen), { timeout: 20_000 }).toBe(false);
    expect(errors).toEqual([]);
  });

  test('has ten rainbows: a finished one is followed by a bigger one, and the tenth is the last', async ({ page }) => {
    // Ten whole rides, each with its finale, on a game clock that runs slow in a software browser.
    test.setTimeout(600_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.setViewportSize(PHONE);
    await openRide(page);

    const dots = page.getByRole('img', { name: /^Rainbow \d+ of 10$/ });
    const next = page.getByRole('button', { name: 'Next rainbow' });
    const again = page.getByRole('button', { name: 'Play again' });
    const finished = page.getByRole('button', { name: 'All done' });

    /** Lets the ride finish, with the whole of the finale, and waits for the pool. */
    const finish = async (): Promise<void> => {
      await page.evaluate(() => window.__ua!.wonders.inside!.wonder.celebrate());
      for (let i = 0; i < 40 && (await stateOf(page)).phase !== 'after'; i++) {
        await page.evaluate(() => window.__ua!.wonders.inside!.stage.step(2));
      }
      expect((await stateOf(page)).phase, 'the finale reaching the pool').toBe('after');
    };

    // The first rainbow is the one that is always there, and nothing is offered while she rides it.
    expect((await stateOf(page)).level).toBe(1);
    await expect(dots).toHaveAttribute('aria-label', 'Rainbow 1 of 10');
    await expect(dots.locator('.wonder-level')).toHaveCount(10);
    await expect(next).toBeHidden();

    await finish();
    await expect(next).toBeVisible();
    await expect(again).toBeVisible();
    await expect(finished).toBeVisible();
    await shot(page, `${SCRATCH}/ride-next.png`);

    // Three buttons still fit on a small screen, each one wide enough for a finger, none on another.
    for (const size of [{ width: 320, height: 568 }, { width: 280, height: 500 }, PHONE]) {
      await page.setViewportSize(size);
      const boxes = (
        await Promise.all([again, next, finished].map((b) => b.boundingBox().then((box) => box ?? null)))
      ).sort((a, b) => (a?.x ?? 0) - (b?.x ?? 0));
      for (const box of boxes) {
        expect(box, `a button on a ${size.width} wide screen`).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(size.width);
        expect(box!.width).toBeGreaterThanOrEqual(44);
      }
      for (let i = 1; i < boxes.length; i++) {
        expect(boxes[i]!.x, `buttons at ${size.width} wide`).toBeGreaterThanOrEqual(
          boxes[i - 1]!.x + boxes[i - 1]!.width,
        );
      }
    }

    // The next rainbow is a new ride from the start, one up, with no stars yet.
    await next.click();
    await expect.poll(async () => (await stateOf(page)).phase).toBe('play');
    expect((await stateOf(page)).level).toBe(2);
    expect((await stateOf(page)).stars).toBe(0);
    await expect(dots).toHaveAttribute('aria-label', 'Rainbow 2 of 10');
    await expect(next).toBeHidden();
    const fresh = await ride(page);
    expect(fresh.place).toBe('ride');
    expect(fresh.part).toBeNull();

    // And so on up to the tenth, which has none after it. Play again stays on the same rainbow.
    for (let n = 2; n < 10; n++) {
      await finish();
      await next.click();
      await expect.poll(async () => (await stateOf(page)).level).toBe(n + 1);
    }
    await expect(dots).toHaveAttribute('aria-label', 'Rainbow 10 of 10');
    await finish();
    await expect(next).toBeHidden();
    await expect(again).toBeVisible();
    await expect(finished).toBeVisible();
    await again.click();
    await expect.poll(async () => (await stateOf(page)).phase).toBe('play');
    expect((await stateOf(page)).level).toBe(10);

    // Closing it and opening it again starts the first one again: how far she got is not saved.
    await page.locator('.wonder-done').click();
    await expect.poll(() => page.evaluate(() => window.__ua!.wonders.isOpen), { timeout: 20_000 }).toBe(false);
    await openRide(page);
    expect((await stateOf(page)).level).toBe(1);
    await page.locator('.wonder-done').click();
    await expect.poll(() => page.evaluate(() => window.__ua!.wonders.isOpen), { timeout: 20_000 }).toBe(false);
    expect(errors).toEqual([]);
  });
});
