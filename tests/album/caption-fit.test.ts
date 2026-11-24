import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CAPTION_BESIDE, CAPTION_LEAST_PX, roomFor, roomForAll } from '../../src/ui/album/caption-fit';

/** Every letter, space and mark is this wide, so the width of a line is how long it is. */
const widthOf = (text: string): number => text.length * 6;

describe('the room a caption needs to be whole', () => {
  it('is the width of the word, for one word', () => {
    expect(roomFor('Photographer', widthOf)).toBe(72);
  });

  it('is nothing for a caption with nothing in it', () => {
    expect(roomFor('', widthOf)).toBe(0);
    expect(roomFor('   ', widthOf)).toBe(0);
  });

  it('is the width of the longer line when two words are on two lines', () => {
    expect(roomFor('Say cheese!', widthOf)).toBe(7 * 6);
  });

  it('splits more words where the two lines come out most alike, and never inside a word', () => {
    expect(roomFor('A shining finish', widthOf)).toBe(9 * 6);
    expect(roomFor('Two hundred words', widthOf)).toBe(11 * 6);
    expect(roomFor('The treasure house', widthOf)).toBe(12 * 6);
  });

  it('is the whole caption on one line when that is no wider than the best of two', () => {
    const narrowSpaces = (text: string): number => [...text].reduce((sum, c) => sum + (c === ' ' ? 40 : 1), 0);
    expect(roomFor('a b', narrowSpaces)).toBe(1);
  });

  it('is the widest of the captions on a page, to the next whole pixel and two to spare', () => {
    expect(roomForAll(['Hello', 'Photographer', 'Say cheese!'], widthOf)).toBe(72 + 2);
    expect(roomForAll(['1.5', ''], (text) => text.length * 4.3)).toBe(Math.ceil(3 * 4.3) + 2);
  });

  it('is nothing for a page with no captions', () => {
    expect(roomForAll([], widthOf)).toBe(0);
    expect(roomForAll(['', ''], widthOf)).toBe(0);
  });
});

describe('the captions in album.css and the room in caption-fit.ts', () => {
  const css = readFileSync(new URL('../../src/ui/album/album.css', import.meta.url), 'utf8');
  const rule = css.match(/\n\.sticker-caption \{([^}]*)\}/)?.[1] ?? '';

  it('are given the card beside the picture less its borders, which is what the page is laid out by', () => {
    // The card is its picture and 22px (book-fit.ts). Its border is 3px a side and its padding 4px, so
    // the caption's own room is the picture and 8px, and it is lent the padding.
    expect(rule).toContain('width: calc(100% + 8px);');
    expect(CAPTION_BESIDE).toBe(22 - 2 * 3);
  });

  it('are never drawn smaller than the size they are measured at, while the card has the room', () => {
    expect(rule).toContain(`font-size: min(clamp(${CAPTION_LEAST_PX}px, `);
    expect(rule).toContain(`calc((var(--pic) + ${CAPTION_BESIDE}px) * var(--caption-k, 1))`);
  });
});
