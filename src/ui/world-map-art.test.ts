import { describe, expect, it } from 'vitest';
import { ISLAND_PINS } from '../content/world-map';
import { islandArt } from './world-map-art';

/** Where a place stands on the picture, which is 1600 by 1000 where a place is set in tenths of a percent. */
const place = (id: string): { x: number; y: number } => {
  const pin = ISLAND_PINS.find((p) => p.id === id);
  if (!pin) throw new Error(`no place called ${id}`);
  return { x: Math.round(pin.at.x * 1.6), y: pin.at.y };
};

const art = islandArt();

/** The numbers in a tag of the picture, which is found by something it draws with. */
const numbersIn = (tag: RegExp, pick: RegExp): number[] => {
  const found = art.match(tag)?.[0];
  if (!found) throw new Error(`the picture has no ${tag}`);
  const numbers = found.match(pick);
  if (!numbers) throw new Error(`${found} has no ${pick}`);
  return numbers.slice(1).map(Number);
};

describe('the picture of the island', () => {
  it('stands the palace and the magic hall over their places, wherever the places are', () => {
    for (const [id, paint] of [
      ['palace', '#f7a8d2'],
      ['hall', '#e9a0d8'],
    ] as const) {
      const [x, y] = numbersIn(
        new RegExp(`<g[^>]*(?:fill="${paint}"[^>]*translate|translate[^>]*fill="${paint}")[^>]*>`),
        /translate\((-?\d+) (-?\d+)\)/,
      );
      expect({ x, y }, id).toEqual({ x: place(id).x, y: place(id).y - 54 });
    }
  });

  it('lays the white patch under both of Santa places', () => {
    const [cx, , rx] = numbersIn(/<ellipse[^>]*fill="#f4f8ff"[^>]*>/, /cx="(\d+)" cy="(\d+)" rx="(\d+)"/);
    for (const id of ['santa', 'cabin']) {
      expect(place(id).x, id).toBeGreaterThan(cx! - rx!);
      expect(place(id).x, id).toBeLessThan(cx! + rx!);
    }
  });

  it('moves the crystals with the cave', () => {
    const [dx, dy] = numbersIn(/<path transform="translate\([^"]*\)" d="M300 840/, /translate\((-?\d+) (-?\d+)\)/);
    // They were drawn for a cave at 368 across and 800 down.
    expect({ dx, dy }).toEqual({ dx: place('cave').x - 368, dy: place('cave').y - 800 });
  });

  it('runs every road from one place to another, so no road ends in the air', () => {
    const roads = [...art.matchAll(/<path d="M(\d+) (\d+)Q-?\d+ -?\d+ (\d+) (\d+)"[^>]*stroke="#fff6d6"/g)];
    expect(roads.length).toBeGreaterThanOrEqual(12);
    const places = ISLAND_PINS.map((pin) => place(pin.id));
    const isAPlace = (x: number, y: number): boolean => places.some((p) => p.x === x && p.y === y);
    for (const road of roads) {
      const [x1, y1, x2, y2] = road.slice(1).map(Number) as [number, number, number, number];
      expect(isAPlace(x1, y1), `a road starts at ${x1}, ${y1}`).toBe(true);
      expect(isAPlace(x2, y2), `a road ends at ${x2}, ${y2}`).toBe(true);
    }
  });
});
