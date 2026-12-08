import { describe, expect, it } from 'vitest';
import { Rng } from '../../../domain/rng';
import { Particles } from '../../engine/particles';
import { recorder } from '../../sound';
import { react, type Scene } from './reactions';
import type { Heard } from './residents';

/**
 * The fairy's own voice: a breath of a note or two in the octave above middle C, never a run of high
 * bells, which read as a doorbell and rang over everything else in the garden.
 */

const scene = (): { heard: (e: Heard) => void; sound: ReturnType<typeof recorder> } => {
  const sound = recorder();
  const s: Scene = {
    fx: new Particles(64, () => 0.5),
    rng: new Rng(3),
    sound,
    width: () => 480,
    ripple: () => undefined,
  };
  return { heard: (e: Heard) => react(e, s), sound };
};

const notesOf = (sound: ReturnType<typeof recorder>): { voice: string; midi: number; gain: number }[] =>
  sound.played.flatMap((p) => ('voice' in p ? [{ voice: p.voice, midi: p.midi, gain: p.options.gain ?? 1 }] : []));

const fairyPoke: Heard = { is: 'poke', prize: 'fairy', x: 240, y: 180, look: 0 };

describe('the fairy', () => {
  it('speaks with a breath, and never with a high bell', () => {
    const { heard, sound } = scene();
    heard(fairyPoke);
    const notes = notesOf(sound);
    expect(notes.length).toBeGreaterThan(0);
    expect(notes.every((n) => n.voice === 'flute')).toBe(true);
  });

  it('keeps to the octave above middle C, and plays no more than a couple of notes', () => {
    const { heard, sound } = scene();
    heard(fairyPoke);
    const notes = notesOf(sound);
    expect(notes.length).toBeLessThanOrEqual(2);
    for (const note of notes) {
      expect(note.midi).toBeGreaterThanOrEqual(72);
      expect(note.midi).toBeLessThan(84);
      expect(note.gain).toBeLessThan(0.4);
    }
  });

  it('blesses a flower in the same voice, so a blessing sounds like her', () => {
    const { heard, sound } = scene();
    heard({ is: 'bless', x: 200, y: 150 });
    const notes = notesOf(sound);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.voice).toBe('flute');
    expect(notes[0]!.midi).toBeLessThan(84);
  });

  it('says nothing at all as it drifts and leaves its dust, which is only light', () => {
    const { heard, sound } = scene();
    for (let i = 0; i < 20; i++) heard({ is: 'dust', prize: 'fairy', x: 200 + i, y: 150, n: 1 });
    expect(sound.played).toHaveLength(0);
  });
});
