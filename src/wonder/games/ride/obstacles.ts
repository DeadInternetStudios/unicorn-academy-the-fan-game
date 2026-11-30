import { Rng } from '../../../domain/rng';
import { FEET } from '../../engine/herd';
import { CRUISE, RIDE_HEIGHT, Runner } from './runner';
import type { Track } from './track';

/**
 * What stands on the rainbow for her to leap over, or to bump into a little and ride on from. An
 * obstacle is never a wall and never a loss: a rider who runs into one is slowed for a moment
 * (`Runner.bump`), the obstacle bursts into light, and nothing is taken away. Each is a short and
 * soft thing, set down in the gap between two motifs of stars and never inside one, so a leap for
 * the stars is not turned aside.
 *
 * Each is put only where a plain leap clears it, found by riding it (`leapWindow`), so none is a
 * wall, however the rainbow rises and falls there.
 *
 * They are laid from a random stream of their own, so the stars and hoops of a rainbow hang exactly
 * where they would hang with no obstacles, and a ride can be set beside the same ride without them.
 */

export type ObstacleKind = 'cloud' | 'gumdrop' | 'crystal';

/** Ahead of her, hit (and bursting, which takes `BURST` seconds), or ridden over without a touch. */
export type ObstacleState = 'ahead' | 'hit' | 'cleared';

export interface Obstacle {
  readonly id: number;
  readonly kind: ObstacleKind;
  /** The middle of its foot on the rainbow. */
  readonly x: number;
  /** How far its picture reaches either side of its middle, and how tall it stands, in units. */
  readonly half: number;
  readonly height: number;
  /** Which of the seven colours of the rainbow it is tinted with. */
  readonly tint: number;
  state: ObstacleState;
  /** Seconds since it was hit, and 0 until then. */
  age: number;
}

/** What a rainbow asks for: how many of the gaps have one and which kinds may stand in them. */
export interface ObstacleTuning {
  /** The share of the gaps between motifs that has an obstacle, 0 to 1. */
  readonly chance: number;
  /** The kinds that may be made, the softest first. */
  readonly kinds: readonly ObstacleKind[];
}

export interface ObstacleSpec extends ObstacleTuning {
  /** The seed of the stream that lays them. It is never the course's own. */
  readonly seed: number;
}

/**
 * How big each kind is. The biggest is 44 units tall and 34 wide to either side: a plain leap from
 * the rainbow stays over a 48 unit thing for 166 units of its way at the speed she rides at, and the
 * widest obstacle with a body either side is 100 units across.
 */
export const KINDS: Readonly<Record<ObstacleKind, { readonly half: number; readonly height: number }>> = {
  cloud: { half: 34, height: 32 },
  gumdrop: { half: 26, height: 40 },
  crystal: { half: 22, height: 44 },
};

/** How far her body reaches either side of her middle when she is bumped. */
export const BODY = 16;
/** How far below the top of an obstacle her hooves may go before it is a touch and not a graze. */
export const GRACE = 8;
/** Where her hooves are above the middle of the rainbow when she runs on it. */
export const SURFACE = RIDE_HEIGHT - FEET;
/** How long an obstacle takes to burst after it is hit. */
export const BURST = 0.4;
/** How long a burst obstacle is kept, for the light it leaves, before it is let go. */
const KEEP = 1.2;

/** The room kept clear between an obstacle and the star shapes either side of it, when there is room for it. */
const MARGIN = 30;
/** The least room kept clear on a narrow gap: the later rainbows have no gap wide enough for more. */
export const TIGHT = 12;
/**
 * More room kept clear between an obstacle and where a leap for the next shape of stars begins, so
 * that a rider who leaps over the obstacle has come down by then, a leap being about 200 units long.
 */
const ROOM_AFTER = 60;
/** How many seconds of a rider's approach must carry a plain leap clean over an obstacle. */
export const MIN_WINDOW = 0.2;
/** No two obstacles are closer than this, middle to middle. */
export const MIN_SPACING = 420;
/** The first obstacle is no sooner than this, so the first seconds are only stars. */
export const FIRST_AT = 900;
/** How far apart the places looked at for one that can be leapt are. */
const LOOK = 24;

/**
 * How hard a bump moves her picture: the kick that squashes her and how far her head tips. A parent
 * who asked for gentler effects gets half of each, so the bump is the same crash and a softer one.
 */
export function bumpMotion(calm: boolean): { readonly squash: number; readonly tip: number } {
  const share = calm ? 0.5 : 1;
  return { squash: -4.2 * share, tip: 0.32 * share };
}

/** The seed of the stream that lays a course's obstacles, from the course's own seed. */
export const obstacleSeed = (courseSeed: number): number => (courseSeed ^ 0x5bd1e995) >>> 0;

/** Whether a rider whose middle is at (`x`, `y`) is inside `o`, with her feet below its top. */
function touches(track: Track, o: Pick<Obstacle, 'x' | 'half' | 'height'>, x: number, y: number): boolean {
  if (x < o.x - o.half - BODY || x > o.x + o.half + BODY) return false;
  const top = track.heightAt(o.x) - SURFACE - o.height;
  return y + FEET > top + GRACE;
}

/** How far apart the places she leaps from are tried, in units. */
const BY = 4;

/**
 * The places, as how far before `o` they are from 20 to 240, from which a plain leap at `speed` is
 * not touched by it, found by riding each one. A hill under it makes it harder or easier, which is
 * why this is ridden and not guessed.
 */
function cleanLeads(track: Track, o: Pick<Obstacle, 'x' | 'half' | 'height'>, speed: number): number[] {
  const leads: number[] = [];
  for (let lead = 20; lead <= 240; lead += BY) {
    const r = new Runner(track, o.x - lead, speed);
    r.tap();
    let hit = false;
    for (let t = 0; t < 2 && r.x < o.x + o.half + BODY + 4 && !hit; t += 1 / 60) {
      r.step(1 / 60);
      hit = touches(track, o, r.x, r.y);
    }
    if (!hit) leads.push(lead);
  }
  return leads;
}

/** How many seconds of her approach, riding at `speed`, would carry a plain leap clean over `o`. */
export function leapWindow(track: Track, o: Pick<Obstacle, 'x' | 'half' | 'height'>, speed = CRUISE): number {
  return (cleanLeads(track, o, speed).length * BY) / speed;
}

/**
 * How far before `o` to leap, to be over it with the most to spare: the middle of the longest run
 * of places that clear it. Null when none does. A stand-in player who knows the game leaps there.
 */
export function leapPoint(track: Track, o: Pick<Obstacle, 'x' | 'half' | 'height'>, speed = CRUISE): number | null {
  const leads = cleanLeads(track, o, speed);
  let best: [number, number] | null = null;
  for (let i = 0, from = 0; i < leads.length; i++) {
    if (i > 0 && leads[i]! - leads[i - 1]! > BY) from = i;
    if (!best || i - from > best[1] - best[0]) best = [from, i];
  }
  return best ? (leads[best[0]]! + leads[best[1]]!) / 2 : null;
}

/**
 * A stand-in player's eye for obstacles, for the lab and the tests: she taps when the next obstacle
 * is as far ahead as the place that clears it best (`leapPoint`), once for each. One that no leap
 * from here clears she rides into.
 */
export class Hurdler {
  private readonly leads = new WeakMap<Obstacle, number>();
  private readonly done = new WeakSet<Obstacle>();

  /** Whether a rider on the rainbow at `x`, riding at `speed`, should tap now for the next of `list`. */
  wants(track: Track, list: readonly Obstacle[], x: number, speed: number): boolean {
    const o = list.find((c) => c.state === 'ahead' && !this.done.has(c) && c.x > x);
    if (!o || o.x - x > 300) return false;
    let lead = this.leads.get(o);
    if (lead === undefined) {
      lead = leapPoint(track, o, speed) ?? 0;
      this.leads.set(o, lead);
    }
    if (lead === 0) {
      this.done.add(o);
      return false;
    }
    if (o.x - x > lead) return false;
    this.done.add(o);
    return true;
  }
}

export class Obstacles {
  readonly list: Obstacle[] = [];
  private readonly rng: Rng;
  private nextId = 1;
  private lastAt = -Infinity;
  /** How far right the last motif reached. */
  private edge = -Infinity;

  constructor(
    private readonly track: Track,
    private readonly spec: ObstacleSpec,
  ) {
    this.rng = new Rng(spec.seed);
  }

  /**
   * A motif has been laid that reaches from `left` to `right`. Puts an obstacle in the gap between
   * it and the one before, if the dice and the ground allow it.
   */
  furnish(left: number, right: number): void {
    const before = this.edge;
    this.edge = Math.max(this.edge, right);
    // The same numbers are drawn whether or not a thing is made, so one gap never changes the next.
    const roll = this.rng.next();
    const pick = this.rng.next();
    const shift = this.rng.range(-0.5, 0.5);
    const tint = Math.floor(this.rng.next() * 7);
    const { kinds, chance } = this.spec;
    // The first gap with room always has one, on a rainbow that has any: a ride must not start with
    // a long run of none while the dice come up against it, for the first thing she meets is what
    // shows her what this is.
    const first = this.lastAt === -Infinity;
    if (before === -Infinity || kinds.length === 0 || chance <= 0 || (roll >= chance && !first)) return;
    const kind = kinds[Math.min(kinds.length - 1, Math.floor(pick * kinds.length))]!;
    const size = KINDS[kind];
    const reach = size.half + BODY;
    let at: number | null = null;
    // The wide room first, and the tight room only where the wide has none.
    for (const margin of [MARGIN, TIGHT]) {
      const lo = Math.max(before + margin + reach, FIRST_AT, this.lastAt + MIN_SPACING);
      const hi = left - margin - reach - ROOM_AFTER;
      if (hi < lo) continue;
      at = this.leapableNear((lo + hi) / 2 + shift * (hi - lo) * 0.5, lo, hi, size);
      if (at !== null) break;
    }
    if (at === null) return;
    this.list.push({
      id: this.nextId++,
      kind,
      x: at,
      half: size.half,
      height: size.height,
      tint,
      state: 'ahead',
      age: 0,
    });
    this.lastAt = at;
  }

  /** The place nearest `want` between `lo` and `hi` that a plain leap clears, or null when none does. */
  private leapableNear(want: number, lo: number, hi: number, size: { half: number; height: number }): number | null {
    const start = Math.min(hi, Math.max(lo, want));
    for (let d = 0; d <= hi - lo; d += LOOK) {
      for (const x of d === 0 ? [start] : [start - d, start + d]) {
        if (x < lo || x > hi) continue;
        if (leapWindow(this.track, { x, ...size }) >= MIN_WINDOW) return x;
      }
    }
    return null;
  }

  /** The obstacle that a rider whose middle is at (`x`, `y`) has run into, now, if any. */
  hit(x: number, y: number): Obstacle | null {
    for (const o of this.list) {
      if (o.state === 'ahead' && touches(this.track, o, x, y)) {
        o.state = 'hit';
        o.age = 0;
        return o;
      }
    }
    return null;
  }

  /** The obstacle she has just got past without touching, if one. */
  pass(x: number): Obstacle | null {
    let found: Obstacle | null = null;
    for (const o of this.list) {
      if (o.state === 'ahead' && x > o.x + o.half + BODY) {
        o.state = 'cleared';
        found = o;
      }
    }
    return found;
  }

  /** Lets the time go by for what has burst. */
  update(dt: number): void {
    for (const o of this.list) if (o.state === 'hit') o.age += dt;
  }

  /** Lets go of what is well behind `x`, and of what has burst and gone. */
  forget(x: number): void {
    let n = 0;
    for (const o of this.list) if (o.x >= x - 500 && !(o.state === 'hit' && o.age > KEEP)) this.list[n++] = o;
    this.list.length = n;
  }

  /**
   * Takes away what is past `x`, and what reaches it: the finale does not want one where its rail
   * begins, and one half over the seam would be left standing on nothing.
   */
  cut(x: number): void {
    let n = 0;
    for (const o of this.list) if (o.x + o.half <= x) this.list[n++] = o;
    this.list.length = n;
    this.edge = Infinity;
  }

  /** Starts over on the same track, and the dice go on from where they were. */
  clear(): void {
    this.list.length = 0;
    this.lastAt = -Infinity;
    this.edge = -Infinity;
  }
}
