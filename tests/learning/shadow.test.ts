import { describe, expect, it } from 'vitest';
import { NEUTRAL_SHADE, type Shade, shadeOf } from '../../src/ui/learning/shadow';

/** A picture as a canvas gives its pixels: `count` of each colour, in red, green, blue and alpha. */
const pixels = (...parts: readonly [count: number, r: number, g: number, b: number, a?: number][]): number[] =>
  parts.flatMap(([count, r, g, b, a = 255]) => Array.from({ length: count }, () => [r, g, b, a]).flat());

const hueOf = ([r, g, b]: Shade): number => {
  const high = Math.max(r, g, b);
  const low = Math.min(r, g, b);
  const chroma = high - low;
  const sixths = high === r ? ((g - b) / chroma) % 6 : high === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
  return (sixths * 60 + 360) % 360;
};
const lightness = ([r, g, b]: Shade): number => (Math.max(r, g, b) + Math.min(r, g, b)) / 510;
const chromaOf = ([r, g, b]: Shade): number => (Math.max(r, g, b) - Math.min(r, g, b)) / 255;

describe('the shade of a shadow', () => {
  it('is green for a green thing, blue for a blue one and red for a red one', () => {
    expect(hueOf(shadeOf(pixels([200, 60, 190, 70])))).toBeCloseTo(124, -1);
    expect(hueOf(shadeOf(pixels([200, 60, 90, 220])))).toBeCloseTo(229, -1);
    expect(hueOf(shadeOf(pixels([200, 220, 50, 40])))).toBeCloseTo(2, -1);
  });

  it('is always dark, so it stands out from the pale window it is drawn in', () => {
    for (const colour of [
      [255, 255, 0],
      [0, 255, 255],
      [255, 255, 255],
      [255, 120, 200],
    ] as const) {
      const shade = shadeOf(pixels([100, ...colour]));
      expect(lightness(shade)).toBeLessThan(0.36);
    }
  });

  it('is the colour of a unicorn with a white body and a green mane, and not of her body', () => {
    const shade = shadeOf(pixels([300, 245, 245, 250], [60, 40, 200, 90]));
    expect(hueOf(shade)).toBeCloseTo(139, -1);
  });

  it('is the colour of a gold unicorn, whose body is most of her', () => {
    const shade = shadeOf(pixels([300, 235, 175, 70], [40, 130, 60, 200]));
    expect(hueOf(shade)).toBeGreaterThan(20);
    expect(hueOf(shade)).toBeLessThan(55);
  });

  it('keeps more colour for a vivid picture than for a pale one with the same hue', () => {
    const vivid = shadeOf(pixels([200, 30, 200, 60]));
    const pale = shadeOf(pixels([200, 150, 180, 155], [600, 250, 250, 250]));
    expect(chromaOf(vivid)).toBeGreaterThan(chromaOf(pale));
  });

  it('is two different shades for two pictures of different colours', () => {
    expect(shadeOf(pixels([100, 40, 200, 90]))).not.toEqual(shadeOf(pixels([100, 220, 70, 60])));
  });

  it('is the book violet for a picture of greys, of nothing, or with no pixels at all', () => {
    expect(shadeOf(pixels([100, 128, 128, 128], [100, 255, 255, 255]))).toEqual(NEUTRAL_SHADE);
    expect(shadeOf(pixels([100, 200, 30, 30, 0]))).toEqual(NEUTRAL_SHADE);
    expect(shadeOf([])).toEqual(NEUTRAL_SHADE);
  });

  it('ignores the see-through pixels of a picture, which are the edge of its shape', () => {
    const plain = shadeOf(pixels([100, 40, 200, 90]));
    expect(shadeOf(pixels([100, 40, 200, 90], [400, 220, 40, 40, 0], [50, 220, 40, 40, 100]))).toEqual(plain);
  });
});
