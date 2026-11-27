import { levelsOf } from '../../../content/wonders';
import { FIRST, type Tuning } from './course';

/**
 * The rainbows of the slide. Each is a little bigger than the one before it, and each has a sky of
 * its own. The first is the ride as it always was, and a child can begin on it every time: no
 * rainbow is locked, and the next is only ever offered after a finale.
 *
 * What grows from one to the next is the length of the ride, how soon the star shapes that ask for
 * a step off the air come in, how close together the shapes hang, how often the biggest of them
 * are made, and how high the hills are. Nothing about the way she rides changes, so what is on a
 * rainbow can always be gathered the way it is on the first.
 */

export const LEVELS = levelsOf('rainbow-ride');

/** What the stars of the first rainbow cost, in points of play. */
const FIRST_COSTS = [15, 44, 82, 128, 180] as const;

/** How much more the last rainbow asks than the first, in each of the ways it grows. */
const LONGER = 1.1;
const SOONER = 0.7;
const CLOSER = 0.3;
const BOLDER = 1.5;
const STEEPER = 0.25;

export interface Level {
  /** Which rainbow, 1 to `LEVELS`. */
  readonly n: number;
  /** What each of the five stars costs in play: always rising. */
  readonly costs: readonly number[];
  readonly course: Tuning;
  /** How much bigger the hills are than the first rainbow's. */
  readonly drama: number;
  /** Which sky of the day's skies it rides through, by position. */
  readonly sky: number;
}

function make(n: number): Level {
  const k = (n - 1) / (LEVELS - 1);
  return {
    n,
    costs: FIRST_COSTS.map((c) => Math.round(c * (1 + LONGER * k))),
    course: {
      fullRide: Math.round(FIRST.fullRide * (1 - SOONER * k)),
      gap: [Math.round(FIRST.gap[0] * (1 - CLOSER * k)), Math.round(FIRST.gap[1] * (1 - CLOSER * k))],
      bold: 1 + BOLDER * k,
    },
    drama: 1 + STEEPER * k,
    sky: n - 1,
  };
}

const ALL: readonly Level[] = Array.from({ length: LEVELS }, (_, i) => make(i + 1));

/** The level for a rainbow, kept between the first and the last, so no number is ever wrong. */
export function levelOf(n: number): Level {
  const i = Number.isFinite(n) ? Math.round(n) : 1;
  return ALL[Math.min(LEVELS, Math.max(1, i)) - 1]!;
}
