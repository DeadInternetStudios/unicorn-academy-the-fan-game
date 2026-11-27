import { describe, expect, it } from 'vitest';
import { levelsOf } from '../../../content/wonders';
import { Rng } from '../../../domain/rng';
import { Meter, STARS } from '../../engine/meter';
import { Course, FIRST, type Group, type MotifName, WORTH } from './course';
import { LEVELS, levelOf } from './levels';
import { RIDE_HEIGHT, Runner } from './runner';
import { eveningAt, SKY_SETS } from './sky';
import { HIGHEST, LOWEST, Track } from './track';

/** How near a star must be to be gathered, and how near to be drawn in: as the game has them. */
const COLLECT = 40;
const MAGNET = 78;
const START = -300;

const numbers = Array.from({ length: LEVELS }, (_, i) => i + 1);
const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

type Skill = 'idle' | 'child' | 'expert';

/**
 * Rides one rainbow as the game does, gathering what she rides through and what is drawn in, and
 * returns how many seconds of play it took to earn the fifth star. A rider who never taps is
 * `idle`, a `child` taps now and then at no particular moment, and an `expert` leaps where each
 * shape of stars begins and steps again where it asks for a step.
 */
function ride(n: number, skill: Skill, seed: number, limit = 600): number {
  const level = levelOf(n);
  const track = new Track(new Rng(seed), level.drama);
  const course = new Course(track, new Rng(seed + 1000), START, level.course);
  const runner = new Runner(track, START, 190);
  const meter = new Meter(level.costs);
  const rng = new Rng(seed + 77);
  const dt = 1 / 60;
  const pending = new WeakSet<Group>();
  let stepAfter = -1;
  let wait = rng.range(0.3, 0.9);
  let time = 0;
  course.fill(START + 1800);
  for (; time < limit && !meter.full; time += dt) {
    course.fill(runner.x + 1500);
    course.forget(runner.x - 700);
    track.forget(runner.x - 1800);
    if (skill === 'child') {
      wait -= dt;
      if (wait <= 0) {
        wait = rng.range(0.55, 1.4);
        runner.tap();
      }
    } else if (skill === 'expert') {
      const next = course.groups.find(
        (g) => !pending.has(g) && g.x > runner.x - 10 && g.motif !== 'trail' && g.motif !== 'hoop',
      );
      if (next && runner.x >= next.x && runner.grounded) {
        runner.tap();
        pending.add(next);
        stepAfter = next.motif === 'double' || next.motif === 'crown' ? 0.36 : next.motif === 'heart' ? 0.3 : -1;
      }
      if (stepAfter >= 0 && !runner.grounded && runner.air >= stepAfter) {
        runner.tap();
        stepAfter = -1;
      }
    }
    const before = runner.x;
    runner.step(dt);
    const pull = 1 - Math.exp(-11 * dt);
    for (const s of course.stars) {
      if (s.taken || s.x < runner.x - 70 || s.x > runner.x + 160) continue;
      const dx = s.x - runner.x;
      const dy = s.y - runner.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < COLLECT * COLLECT) meter.add(s.value + course.take(s));
      else if (d2 < MAGNET * MAGNET && dx > -30) {
        s.x -= dx * pull;
        s.y -= dy * pull;
      }
    }
    for (const hoop of course.hoops) {
      if (hoop.taken) continue;
      if (before < hoop.x && hoop.x <= runner.x && Math.abs(hoop.y - runner.y) < hoop.radius + 16) {
        runner.speedUp(1);
        meter.add(WORTH.hoop + course.takeHoop(hoop));
      }
    }
  }
  return meter.full ? time : Infinity;
}

describe('the ten rainbows', () => {
  it('are as many as the content says, so the screen and the game cannot disagree', () => {
    expect(LEVELS).toBe(10);
    expect(levelsOf('rainbow-ride')).toBe(LEVELS);
    expect(levelsOf('sparkle-sky')).toBe(1);
  });

  it('begin with the ride as it always was: the first is exactly the numbers that came before levels', () => {
    const first = levelOf(1);
    expect(first.costs).toEqual([15, 44, 82, 128, 180]);
    expect(first.course).toEqual(FIRST);
    expect(first.drama).toBe(1);
    expect(first.sky).toBe(0);
    // And a course made with them is the very course a game made before there were levels.
    const a = new Course(new Track(new Rng(5)), new Rng(1005), START);
    const b = new Course(new Track(new Rng(5), first.drama), new Rng(1005), START, first.course);
    a.fill(9000);
    b.fill(9000);
    expect(b.stars).toEqual(a.stars);
    expect(b.hoops).toEqual(a.hoops);
  });

  it('keep a number that is not one of them on the nearest that is, and never throw', () => {
    expect(levelOf(0).n).toBe(1);
    expect(levelOf(-7).n).toBe(1);
    expect(levelOf(11).n).toBe(LEVELS);
    expect(levelOf(2.6).n).toBe(3);
    expect(levelOf(Number.NaN).n).toBe(1);
    expect(levelOf(Number.POSITIVE_INFINITY).n).toBe(1);
  });

  it('make a meter the game will accept, with costs that are positive and always rising', () => {
    for (const n of numbers) {
      const { costs } = levelOf(n);
      expect(costs).toHaveLength(STARS);
      expect(() => new Meter(costs)).not.toThrow();
    }
  });

  it('each ask a little more than the one before: more play, closer stars, sooner a step, bigger hills', () => {
    for (let n = 2; n <= LEVELS; n++) {
      const a = levelOf(n - 1);
      const b = levelOf(n);
      for (let s = 0; s < STARS; s++) expect(b.costs[s], `level ${n} star ${s + 1}`).toBeGreaterThan(a.costs[s]!);
      expect(b.course.fullRide).toBeLessThan(a.course.fullRide);
      expect(b.course.gap[0]).toBeLessThan(a.course.gap[0]);
      expect(b.course.gap[1]).toBeLessThan(a.course.gap[1]);
      expect(b.course.bold).toBeGreaterThan(a.course.bold);
      expect(b.drama).toBeGreaterThan(a.drama);
    }
  });

  it('never ask so much that the space between two shapes closes or the hills become cliffs', () => {
    const last = levelOf(LEVELS);
    expect(last.course.gap[0]).toBeGreaterThan(100);
    expect(last.course.gap[0]).toBeLessThan(last.course.gap[1]);
    expect(last.drama).toBeLessThanOrEqual(1.3);
    expect(last.course.fullRide).toBeGreaterThan(1000);
  });
});

describe('the skies of the ten rainbows', () => {
  it('are ten, one for each, and no two are the same day', () => {
    expect(SKY_SETS).toHaveLength(LEVELS);
    const seen = new Set(SKY_SETS.map((s) => JSON.stringify(s.keys)));
    expect(seen.size).toBe(LEVELS);
    for (const n of numbers) expect(SKY_SETS[levelOf(n).sky]).toBeDefined();
    expect(new Set(numbers.map((n) => levelOf(n).sky)).size).toBe(LEVELS);
  });

  it('are made of colours a screen can show, and four skies that a ride passes through in order', () => {
    for (const set of SKY_SETS) {
      expect(set.keys).toHaveLength(4);
      for (const k of set.keys) {
        for (const c of [k.top, k.mid, k.low, k.sun, k.haze]) {
          expect(c).toHaveLength(3);
          for (const v of c) {
            expect(Number.isInteger(v)).toBe(true);
            expect(v).toBeGreaterThanOrEqual(0);
            expect(v).toBeLessThanOrEqual(255);
          }
        }
        expect(k.sunY).toBeGreaterThan(0);
        expect(k.sunY).toBeLessThan(0.8);
        expect(k.stars).toBeGreaterThanOrEqual(0);
        expect(k.stars).toBeLessThanOrEqual(1);
      }
    }
  });

  it('turn their clouds to the evening from one moment to another, and never backward', () => {
    for (const set of SKY_SETS) {
      expect(set.evening[0]).toBeGreaterThanOrEqual(0);
      expect(set.evening[1]).toBeLessThanOrEqual(1);
      expect(set.evening[0]).toBeLessThan(set.evening[1]);
      let last = 0;
      for (let u = 0; u <= 1.0001; u += 0.02) {
        const e = eveningAt(set, u);
        expect(e).toBeGreaterThanOrEqual(last);
        expect(e).toBeGreaterThanOrEqual(0);
        expect(e).toBeLessThanOrEqual(1);
        last = e;
      }
    }
  });

  it('give the first ride the evening it always had', () => {
    for (let u = 0; u <= 1.0001; u += 0.05) {
      const before = Math.min(1, Math.max(0, (u - 0.45) / 0.45));
      expect(eveningAt(SKY_SETS[0]!, u)).toBeCloseTo(before, 12);
    }
  });

  it('show stars only on the nights', () => {
    const day = SKY_SETS.filter((s) => s.keys.every((k) => k.stars === 0)).length;
    const night = SKY_SETS.filter((s) => s.keys.some((k) => k.stars > 0.5)).length;
    expect(day).toBeGreaterThanOrEqual(6);
    expect(night).toBeGreaterThanOrEqual(2);
    // The first, morning to sunset, has none.
    expect(SKY_SETS[0]!.keys.every((k) => k.stars === 0)).toBe(true);
  });
});

describe('the hills of the ten rainbows', () => {
  it('stay between the top and the bottom however long the ride, on every rainbow', () => {
    for (const n of numbers) {
      for (const seed of [1, 2, 3]) {
        const t = new Track(new Rng(seed), levelOf(n).drama);
        t.extend(80000);
        for (let x = 0; x < 80000; x += 25) {
          const y = t.heightAt(x);
          expect(y, `level ${n} seed ${seed} at ${x}`).toBeGreaterThanOrEqual(HIGHEST - 0.5);
          expect(y, `level ${n} seed ${seed} at ${x}`).toBeLessThanOrEqual(LOWEST + 0.5);
        }
      }
    }
  });

  it('are never bent so sharply that the colours of the rainbow would fold over themselves', () => {
    for (const n of numbers) {
      for (const seed of [1, 2, 3, 4]) {
        const t = new Track(new Rng(seed), levelOf(n).drama);
        t.extend(40000);
        for (let x = 0; x < 40000; x += 9) {
          const s = t.slopeAt(x);
          const radius = (1 + s * s) ** 1.5 / Math.max(1e-9, Math.abs(t.bendAt(x)));
          expect(radius, `level ${n} seed ${seed} at ${x}`).toBeGreaterThan(45);
        }
      }
    }
  });

  it('are the same for the same seed, and still smooth: flat only where a hill meets the next', () => {
    for (const n of [1, 5, LEVELS]) {
      const a = new Track(new Rng(3), levelOf(n).drama);
      const b = new Track(new Rng(3), levelOf(n).drama);
      a.extend(9000);
      b.extend(9000);
      expect(a.all).toEqual(b.all);
      for (const h of a.all.slice(1)) {
        expect(a.slopeAt(h.x0 + 0.0001)).toBeCloseTo(0, 3);
        expect(a.slopeAt(h.x1 - 0.0001)).toBeCloseTo(0, 3);
      }
    }
  });

  it('are higher on the last rainbow than on the first, by the same seed', () => {
    const climb = (n: number): number => {
      const t = new Track(new Rng(2), levelOf(n).drama);
      t.extend(30000);
      return mean(t.all.slice(1).map((h) => Math.abs(h.y1 - h.y0)));
    };
    expect(climb(LEVELS)).toBeGreaterThan(climb(1) * 1.1);
  });
});

describe('what hangs on the ten rainbows', () => {
  const made = (n: number, seed: number, to = 12000): { t: Track; c: Course } => {
    const level = levelOf(n);
    const t = new Track(new Rng(seed), level.drama);
    const c = new Course(t, new Rng(seed + 1000), START, level.course);
    c.fill(to);
    return { t, c };
  };

  it('starts every rainbow with stars to ride through, the gentlest thing there is', () => {
    for (const n of numbers) for (const seed of [1, 2, 3]) expect(made(n, seed, 3000).c.groups[0]!.motif).toBe('trail');
  });

  it('hangs more on the way, and more of what asks for a step, on the last than on the first', () => {
    const asking = new Set<MotifName>(['hoop-sky', 'heart', 'double', 'crown']);
    const first = [1, 2, 3, 4, 5, 6].map((s) => made(1, s, 8000).c);
    const last = [1, 2, 3, 4, 5, 6].map((s) => made(LEVELS, s, 8000).c);
    const things = (courses: Course[]): number => mean(courses.map((c) => c.stars.length + c.hoops.length));
    const share = (courses: Course[]): number =>
      mean(courses.map((c) => c.groups.filter((g) => asking.has(g.motif)).length / c.groups.length));
    expect(things(last)).toBeGreaterThan(things(first) * 1.2);
    expect(share(last)).toBeGreaterThan(share(first) + 0.1);
  });

  it('puts every star and hoop above the rainbow, never in it, on every rainbow', () => {
    for (const n of numbers) {
      for (const seed of [1, 2, 3]) {
        const { t, c } = made(n, seed, 14000);
        for (const s of c.stars) expect(s.y, `level ${n}`).toBeLessThan(t.heightAt(s.x) - RIDE_HEIGHT + 5);
        for (const h of c.hoops) expect(h.y, `level ${n}`).toBeLessThan(t.heightAt(h.x) - 20);
      }
    }
  });

  it('counts the members of every group, so a whole one can be told, on every rainbow', () => {
    for (const n of numbers) {
      const { c } = made(n, 6, 9000);
      for (const g of c.groups) {
        const members = c.stars.filter((s) => s.group === g.id).length + c.hoops.filter((h) => h.group === g.id).length;
        expect(members, `level ${n} ${g.motif} at ${g.x.toFixed(0)}`).toBe(g.size);
        expect(g.size).toBeGreaterThan(0);
      }
    }
  });

  it('can be gathered on every rainbow: what is hung is where a rider who leaps at the right moment reaches it', () => {
    for (const n of numbers) {
      const level = levelOf(n);
      const fractions = new Map<MotifName, number[]>();
      for (const seed of [1, 2, 3, 4]) {
        const { t, c } = made(n, seed, 11000);
        const r = new Runner(t, START);
        const pending = c.groups.filter((g) => g.motif !== 'trail' && g.motif !== 'hoop').sort((a, b) => a.x - b.x);
        let stepAfter = -1;
        for (let time = 0; time < 120 && r.x < 10500; time += 1 / 60) {
          const next = pending[0];
          if (next && r.x >= next.x && r.grounded) {
            r.tap();
            stepAfter = next.motif === 'double' || next.motif === 'crown' ? 0.36 : next.motif === 'heart' ? 0.3 : -1;
            pending.shift();
          }
          if (stepAfter >= 0 && !r.grounded && r.air >= stepAfter) {
            r.tap();
            stepAfter = -1;
          }
          r.step(1 / 60);
          for (const s of c.stars) if (!s.taken && Math.hypot(s.x - r.x, s.y - r.y) < COLLECT) c.take(s);
          for (const h of c.hoops) {
            if (!h.taken && Math.abs(h.x - r.x) < 12 && Math.abs(h.y - r.y) < h.radius) {
              c.takeHoop(h);
              r.speedUp(1);
            }
          }
        }
        for (const g of c.groups) {
          if (g.x > 10000) continue;
          const list = fractions.get(g.motif) ?? [];
          list.push(g.got / g.size);
          fractions.set(g.motif, list);
        }
      }
      const report = [...fractions].map(([m, f]) => `${m} ${mean(f).toFixed(2)} of ${f.length}`).join(', ');
      for (const [motif, list] of fractions) {
        expect(mean(list), `level ${level.n} ${motif}: ${report}`).toBeGreaterThan(
          motif === 'trail' || motif === 'hoop' ? 0.9 : 0.6,
        );
      }
    }
  });
});

describe('a ride on each of the ten rainbows', () => {
  const seeds = [1, 2, 3, 4, 5, 6];
  const times = (n: number, skill: Skill): number[] => seeds.map((s) => ride(n, skill, s));

  it('can be finished by a rider who never taps, by a child who taps now and then and by one who knows the game', () => {
    for (const n of numbers) {
      for (const skill of ['idle', 'child', 'expert'] as const) {
        for (const t of times(n, skill)) {
          expect(t, `rainbow ${n}, ${skill}`).toBeLessThan(150);
        }
      }
    }
  });

  it('takes a child about forty seconds on the first rainbow and over a third longer on the last', () => {
    const first = mean(times(1, 'child'));
    const last = mean(times(LEVELS, 'child'));
    // The first has always been about forty seconds for a child tapping as they like.
    expect(first).toBeGreaterThan(30);
    expect(first).toBeLessThan(50);
    expect(last).toBeGreaterThan(first * 1.3);
    expect(last).toBeLessThan(90);
  });

  it('is longer three rainbows on, for each kind of rider', () => {
    for (const skill of ['idle', 'child', 'expert'] as const) {
      for (const n of [1, 4, 7]) {
        expect(mean(times(n + 3, skill)), `${skill} from rainbow ${n}`).toBeGreaterThan(mean(times(n, skill)));
      }
    }
  });
});
