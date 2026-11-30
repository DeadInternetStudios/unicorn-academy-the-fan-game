import { chromium } from '@playwright/test';
import { args } from '../lib/args';
import { ORIGIN } from './origin';
import { silence } from './silence';

/**
 * The rainbow slide in a real browser, ridden by a rider who never taps, so every obstacle on the
 * way is run into. Each sixtieth of a second it writes down the stars and which obstacles are hit,
 * and says what the ride cost her: nothing may. It fails when the stars ever go down, when the ride
 * does not reach its finale, when no obstacle was hit on a rainbow that has them, or when the page
 * says anything went wrong. The browser is muted.
 *   tsx tools/qa/ride-bumps.ts [levels, such as 1,5,10] [seed] [seconds a frame: 0.0167, or 0.05 for a slow phone] [calm, for gentler effects]
 * Run with the development server up (see `origin.ts`).
 */
const levels = (args[0] ?? '1,10').split(',').map(Number);
const seed = Number(args[1] ?? 7);
const frame = Number(args[2] ?? 1 / 60);
const calm = args[3] === 'calm';

const browser = await chromium.launch({ args: ['--mute-audio'] });
let failed = false;
for (const level of levels) {
  const context = await browser.newContext({ viewport: { width: 863, height: 360 }, deviceScaleFactor: 1 });
  await silence(context);
  const page = await context.newPage();
  const trouble: string[] = [];
  page.on('pageerror', (e) => trouble.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') trouble.push(m.text());
  });
  await page.goto(
    `${ORIGIN}/tools/lab/wonder.html?game=rainbow-ride&manual=1&seed=${seed}&level=${level}&herd=wildstar,leaf,glacier&quality=0${calm ? '&calm=1' : ''}`,
    { waitUntil: 'commit' },
  );
  await page.waitForFunction(() => (window as unknown as { lab?: unknown }).lab !== undefined, undefined, {
    timeout: 400_000,
  });
  const ride = await page.evaluate((frame) => {
    interface Lab {
      step(seconds: number): void;
      wonder: {
        stars: number;
        phase: string;
        inspect(): { course: { obstacles: { state: string; kind: string }[] } };
      };
    }
    const lab = (window as unknown as { lab: Lab }).lab;
    const hit = new Set<object>();
    const kinds = new Set<string>();
    let before = 0;
    let wentDown = 0;
    let time = 0;
    let most = 0;
    for (; time < 200 && lab.wonder.phase === 'play'; time += frame) {
      lab.step(frame);
      if (lab.wonder.stars < before) wentDown++;
      before = lab.wonder.stars;
      const list = lab.wonder.inspect().course.obstacles;
      most = Math.max(most, list.length);
      for (const o of list) {
        if (o.state === 'hit') {
          hit.add(o);
          kinds.add(o.kind);
        }
      }
    }
    return {
      seconds: Math.round(time * 10) / 10,
      stars: lab.wonder.stars,
      phase: lab.wonder.phase,
      starsWentDown: wentDown,
      bumps: hit.size,
      kinds: [...kinds].sort(),
      mostAtOnce: most,
    };
  }, frame);
  const problems = [
    ride.starsWentDown > 0 ? 'the stars went down' : '',
    ride.phase !== 'finale' || ride.stars !== 5 ? 'the ride did not reach its finale' : '',
    ride.bumps === 0 ? 'no obstacle was hit' : '',
    ...trouble.map((t) => `the page said: ${t}`),
  ].filter(Boolean);
  console.log(
    `rainbow ${level}: ${JSON.stringify(ride)}${problems.length ? `  PROBLEM: ${problems.join('; ')}` : '  ok'}`,
  );
  if (problems.length) failed = true;
  await context.close();
}
await browser.close();
if (failed) process.exit(1);
