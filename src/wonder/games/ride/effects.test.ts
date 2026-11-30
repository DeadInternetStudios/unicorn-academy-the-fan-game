import { describe, expect, it } from 'vitest';
import { Rng } from '../../../domain/rng';
import type { Particles } from '../../engine/particles';
import type { WonderSound } from '../../sound';
import { Effects } from './effects';

interface Spark {
  size?: number;
  shape?: string;
  add?: boolean;
}
interface Note {
  kind: 'note' | 'fx';
  gain: number;
}

/** An effects object whose particles, sounds and shakes are written down instead of shown. */
function recorded(): { effects: Effects; sparks: Spark[]; heard: Note[]; felt: string[] } {
  const sparks: Spark[] = [];
  const heard: Note[] = [];
  const felt: string[] = [];
  const fx = { count: (n: number) => n, emit: (p: Spark) => void sparks.push(p) } as unknown as Particles;
  const sound = {
    note: (_voice: string, _midi: number, o: { gain?: number } = {}) =>
      void heard.push({ kind: 'note', gain: o.gain ?? 1 }),
    fx: (_name: string, o: { gain?: number } = {}) => void heard.push({ kind: 'fx', gain: o.gain ?? 1 }),
  } as unknown as WonderSound;
  const feel = {
    shake: (a: number) => void felt.push(`shake ${a}`),
    flash: (a: number) => void felt.push(`flash ${a}`),
  };
  return { effects: new Effects(fx, sound, new Rng(5), feel, () => 0), sparks, heard, felt };
}

describe('what a clean leap shows and sounds like', () => {
  it('is seen and heard as much as a star is, and is not a crash', () => {
    const star = recorded();
    star.effects.star(0, 0, false, 0);
    const leap = recorded();
    leap.effects.cleared(0, 0, 2);
    const bump = recorded();
    bump.effects.bump('cloud', 0, 0, 1, 2);

    const sparks = (r: { sparks: Spark[] }) => r.sparks.filter((p) => p.shape !== 'ring');
    expect(sparks(leap).length).toBeGreaterThanOrEqual(sparks(star).length);
    expect(leap.sparks.length).toBeLessThan(bump.sparks.length);
    // Solid colour, not added light: light on a pale day sky is white on white and cannot be seen.
    for (const p of sparks(leap)) {
      expect(p.size).toBeGreaterThanOrEqual(8);
      expect(p.add).toBe(false);
    }

    const notes = leap.heard.filter((h) => h.kind === 'note');
    expect(leap.heard).toHaveLength(1);
    expect(notes).toHaveLength(1);
    const bell = star.heard.find((h) => h.kind === 'note')!.gain;
    expect(notes[0]!.gain).toBeGreaterThanOrEqual(0.15);
    expect(notes[0]!.gain).toBeLessThanOrEqual(bell / 2);
  });

  it('never shakes or flashes the picture', () => {
    const leap = recorded();
    for (let tint = 0; tint < 7; tint++) leap.effects.cleared(40 * tint, 10, tint);
    expect(leap.felt).toEqual([]);
  });
});
