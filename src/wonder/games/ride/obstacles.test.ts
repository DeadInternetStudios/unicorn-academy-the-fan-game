import { describe, expect, it } from 'vitest';
import { Rng } from '../../../domain/rng';
import { FEET } from '../../engine/herd';
import {
  BODY,
  bumpMotion,
  FIRST_AT,
  GRACE,
  KINDS,
  leapPoint,
  leapWindow,
  MIN_SPACING,
  MIN_WINDOW,
  type Obstacle,
  type ObstacleKind,
  type ObstacleSpec,
  Obstacles,
  SURFACE,
} from './obstacles';
import { RIDE_HEIGHT, Runner } from './runner';
import { Track } from './track';

const ALL: readonly ObstacleKind[] = ['cloud', 'gumdrop', 'crystal'];
const spec = (seed: number, chance = 1): ObstacleSpec => ({ seed, chance, kinds: ALL });

/** A track to lay on, long enough for the tests, and a set of obstacles with a motif every 520 units. */
function laid(seed: number, chance = 1, motifs = 40): { track: Track; made: Obstacles } {
  const track = new Track(new Rng(seed), 1);
  track.extend(motifs * 520 + 1500);
  const made = new Obstacles(track, spec(seed + 9, chance));
  // A motif of 160 units, then a gap of 360, as the first rainbow lays them.
  for (let i = 0; i < motifs; i++) made.furnish(340 + i * 520, 340 + i * 520 + 160);
  return { track, made };
}

describe('the kinds of obstacle', () => {
  it('are short and narrow enough for a plain leap to clear, and the softest is the lowest', () => {
    for (const kind of ALL) {
      expect(KINDS[kind].height, kind).toBeLessThanOrEqual(44);
      expect(KINDS[kind].half, kind).toBeLessThanOrEqual(34);
      expect(KINDS[kind].height, kind).toBeGreaterThanOrEqual(30);
    }
    expect(KINDS.cloud.height).toBeLessThan(KINDS.gumdrop.height);
  });

  it('stand where her hooves stand: the top of the rainbow', () => {
    expect(SURFACE).toBe(RIDE_HEIGHT - FEET);
    expect(SURFACE).toBeGreaterThan(20);
    expect(SURFACE).toBeLessThan(30);
  });
});

describe('laying obstacles', () => {
  it('puts none before the first stars have gone by, and none on a rainbow that asks for none', () => {
    const { made } = laid(1, 1);
    expect(made.list.length).toBeGreaterThan(5);
    for (const o of made.list) expect(o.x).toBeGreaterThanOrEqual(FIRST_AT);
    const none = laid(1, 0).made;
    expect(none.list).toHaveLength(0);
  });

  it('puts one in the first gap that has room whatever the dice say, so a ride never starts with none', () => {
    const firsts: number[] = [];
    for (let seed = 1; seed <= 60; seed++) {
      const { made } = laid(seed, 0.01);
      expect(made.list.length, `seed ${seed}`).toBeGreaterThanOrEqual(1);
      firsts.push(made.list[0]!.x);
    }
    // Two gaps at the most go by before it, where the dice would have left a stranger waiting.
    expect(Math.max(...firsts)).toBeLessThan(FIRST_AT + 3 * 520);
    expect(Math.min(...firsts)).toBeGreaterThanOrEqual(FIRST_AT);
  });

  it('keeps every one clear of the motifs either side of it, and apart from each other', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const { made } = laid(seed);
      const xs = made.list.map((o) => o.x);
      for (let i = 1; i < xs.length; i++)
        expect(xs[i]! - xs[i - 1]!, `seed ${seed}`).toBeGreaterThanOrEqual(MIN_SPACING);
      for (const o of made.list) {
        const i = Math.round((o.x - 340) / 520 - 0.5);
        const before = 340 + i * 520 + 160;
        const after = 340 + (i + 1) * 520;
        expect(o.x - o.half - BODY, `seed ${seed} at ${o.x}`).toBeGreaterThanOrEqual(before + 29);
        expect(o.x + o.half + BODY, `seed ${seed} at ${o.x}`).toBeLessThanOrEqual(after - 29);
      }
    }
  });

  it('stands each only where a plain leap clears it for a fifth of a second or more, hill or no hill', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const { track, made } = laid(seed);
      for (const o of made.list)
        expect(leapWindow(track, o), `seed ${seed} at ${Math.round(o.x)}`).toBeGreaterThanOrEqual(MIN_WINDOW);
    }
  });

  it('puts one in most of the gaps it is asked to, even over hills, and not none', () => {
    let gaps = 0;
    let laidOn = 0;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const { made } = laid(seed, 1, 30);
      gaps += 29;
      laidOn += made.list.length;
    }
    // The first 900 units have none, and a gap of the 520 has one when the spacing allows: 420.
    expect(laidOn / gaps).toBeGreaterThan(0.6);
  });

  it('lays the same ones for the same seed, and others for another', () => {
    const a = laid(3).made.list.map((o) => [o.kind, Math.round(o.x), o.tint]);
    const b = laid(3).made.list.map((o) => [o.kind, Math.round(o.x), o.tint]);
    const c = laid(4).made.list.map((o) => [o.kind, Math.round(o.x), o.tint]);
    expect(b).toEqual(a);
    expect(c).not.toEqual(a);
  });

  it('lays only the kinds the rainbow allows', () => {
    const track = new Track(new Rng(2), 1);
    track.extend(30000);
    const made = new Obstacles(track, { seed: 5, chance: 1, kinds: ['cloud'] });
    for (let i = 0; i < 50; i++) made.furnish(340 + i * 520, 500 + i * 520);
    expect(made.list.length).toBeGreaterThan(5);
    for (const o of made.list) expect(o.kind).toBe('cloud');
  });

  it('draws the dice of a gap the same whether a thing is made there or not, so a gap is the same on a busier rainbow', () => {
    const track = new Track(new Rng(2), 1);
    track.extend(30000);
    const full = new Obstacles(track, { seed: 5, chance: 1, kinds: ALL });
    const half = new Obstacles(track, { seed: 5, chance: 0.5, kinds: ALL });
    for (let i = 0; i < 40; i++) {
      full.furnish(340 + i * 520, 500 + i * 520);
      half.furnish(340 + i * 520, 500 + i * 520);
    }
    // The gap each stands in is told by where it is: the one in a gap has the kind and the colour that
    // the same gap has on the other.
    const gapOf = (o: Obstacle): number => Math.floor((o.x - 340) / 520);
    const fullBy = new Map(full.list.map((o) => [gapOf(o), o]));
    let same = 0;
    for (const o of half.list) {
      const other = fullBy.get(gapOf(o));
      if (!other) continue;
      same++;
      expect([o.kind, o.tint]).toEqual([other.kind, other.tint]);
    }
    expect(same).toBeGreaterThan(3);
  });
});

describe('running into an obstacle', () => {
  const one = (): { track: Track; made: Obstacles; o: Obstacle } => {
    const { track, made } = laid(2, 1, 6);
    return { track, made, o: made.list[0]! };
  };

  it('is a hit for a rider on the rainbow, once, and then the obstacle is hit and cannot be hit again', () => {
    const { track, made, o } = one();
    const y = track.heightAt(o.x) - RIDE_HEIGHT;
    expect(made.hit(o.x - o.half - BODY - 1, y)).toBeNull();
    expect(made.hit(o.x - o.half, y)).toBe(o);
    expect(o.state).toBe('hit');
    expect(made.hit(o.x, y)).toBeNull();
    expect(made.pass(o.x + o.half + BODY + 100)).toBeNull();
  });

  it('is no hit for a rider whose hooves are above the top, and a graze of the top is no hit', () => {
    const { track, made, o } = one();
    const base = track.heightAt(o.x) - SURFACE;
    const above = base - o.height - FEET - 1;
    expect(made.hit(o.x, above)).toBeNull();
    const graze = base - o.height - FEET + GRACE - 1;
    expect(made.hit(o.x, graze)).toBeNull();
    expect(made.hit(o.x, graze + 3)).toBe(o);
  });

  it('is cleared when she gets past it without a touch, and the one just passed is named', () => {
    const { track, made, o } = one();
    expect(made.pass(o.x)).toBeNull();
    const far = o.x + o.half + BODY + 1;
    expect(made.pass(far)).toBe(o);
    expect(o.state).toBe('cleared');
    expect(made.pass(far + 10)).toBeNull();
    expect(track.heightAt(o.x)).toBeDefined();
  });

  it('is cleared by a leap tapped at the best place for it, which is found by riding it', () => {
    for (const seed of [1, 2, 3, 4]) {
      const { track, made } = laid(seed, 1, 14);
      for (const target of made.list) {
        const lead = leapPoint(track, target)!;
        expect(lead, `seed ${seed} ${target.kind} at ${Math.round(target.x)}`).not.toBeNull();
        const copy = new Obstacles(track, spec(0, 0));
        copy.list.push({ ...target, state: 'ahead', age: 0 });
        const r = new Runner(track, target.x - lead, 250);
        r.tap();
        for (let t = 0; t < 2 && r.x < target.x + 200; t += 1 / 60) {
          r.step(1 / 60);
          expect(copy.hit(r.x, r.y), `seed ${seed} ${target.kind}`).toBeNull();
        }
      }
    }
  });

  it('is cleared by a plain leap tapped in a window of a fifth of a second at the speed she rides at', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const { track, made } = laid(seed, 1, 12);
      for (const target of made.list) {
        // The first moment at which a tap, a body length at a time, carries her over it.
        let clear = 0;
        for (let lead = 20; lead <= 240; lead += 4) {
          const copy = new Obstacles(track, spec(0, 0));
          copy.list.push({ ...target, state: 'ahead', age: 0 });
          const r = new Runner(track, target.x - lead, 250);
          r.tap();
          let hit = false;
          for (let t = 0; t < 2 && r.x < target.x + 200; t += 1 / 60) {
            r.step(1 / 60);
            if (copy.hit(r.x, r.y)) hit = true;
          }
          if (!hit) clear += 4 / 250;
        }
        expect(clear, `seed ${seed} ${target.kind} at ${Math.round(target.x)}`).toBeGreaterThanOrEqual(0.2);
      }
    }
  });
});

describe('what the course lets go of', () => {
  it('forgets what is behind her and what has burst and gone, and cuts what the finale does not want', () => {
    const { track, made } = laid(2, 1, 10);
    const total = made.list.length;
    const o = made.list[1]!;
    made.hit(o.x, track.heightAt(o.x) - RIDE_HEIGHT);
    made.update(0.5);
    expect(o.age).toBeCloseTo(0.5, 5);
    made.forget(0);
    expect(made.list.length).toBe(total);
    made.update(1);
    made.forget(0);
    expect(made.list).not.toContain(o);
    const keep = made.list.filter((p) => p.x + p.half <= 2500).length;
    made.cut(2500);
    expect(made.list.length).toBe(keep);
    made.furnish(3000, 3200);
    expect(made.list.length).toBe(keep);
  });

  it('cuts one that reaches the seam as well as one beyond it, and keeps one that ends at it', () => {
    const { made } = laid(3, 1, 10);
    const o = made.list[2]!;
    const before = made.list.filter((p) => p.x < o.x).length;
    // The seam through its middle, and then a unit short of its far edge: it would stand half over.
    for (const at of [o.x, o.x + o.half - 1]) {
      const { made: m } = laid(3, 1, 10);
      m.cut(at);
      expect(m.list.length, `seam at ${at}`).toBe(before);
      for (const p of m.list) expect(p.x + p.half, `seam at ${at}`).toBeLessThanOrEqual(at);
    }
    const { made: m } = laid(3, 1, 10);
    m.cut(o.x + o.half);
    expect(m.list.length).toBe(before + 1);
  });
});

describe('how a bump moves her picture', () => {
  it('squashes her and tips her head, and is half as much for a parent who asked for gentler effects', () => {
    const full = bumpMotion(false);
    const gentle = bumpMotion(true);
    expect(full.squash).toBe(-4.2);
    expect(full.tip).toBe(0.32);
    expect(gentle.squash).toBeCloseTo(full.squash / 2, 9);
    expect(gentle.tip).toBeCloseTo(full.tip / 2, 9);
    expect(gentle.squash).toBeLessThan(0);
    expect(gentle.tip).toBeGreaterThan(0);
  });
});
