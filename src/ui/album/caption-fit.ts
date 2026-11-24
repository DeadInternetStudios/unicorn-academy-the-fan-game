/**
 * How much room the captions under the stickers of a page need. A caption is two lines at the most,
 * and it breaks only at the spaces between its words, so a word is never cut. A page whose widest
 * caption needs more room than a card of the smallest size gives is laid out with bigger cards.
 */

/**
 * What a caption has on each side of the picture's width: the card's own 22px, less the two 3px
 * borders, since the card's padding is lent to the caption (`.sticker-caption` in album.css).
 */
export const CAPTION_BESIDE = 16;

/** The size a caption is drawn at, however small the card, and the size `roomNeeded` measures it at. */
export const CAPTION_LEAST_PX = 12;

/**
 * The width a caption needs to be whole in two lines: the width of its widest line when it is split
 * where the two lines come out most alike, or of the whole of it on one line when that is narrower.
 */
export function roomFor(caption: string, widthOf: (text: string) => number): number {
  const words = caption.split(/\s+/).filter((word) => word !== '');
  if (words.length === 0) return 0;
  let room = widthOf(words.join(' '));
  for (let at = 1; at < words.length; at += 1) {
    const widest = Math.max(widthOf(words.slice(0, at).join(' ')), widthOf(words.slice(at).join(' ')));
    room = Math.min(room, widest);
  }
  return room;
}

/** What the widest of some captions needs, to the next whole pixel and two to spare. */
export function roomForAll(captions: readonly string[], widthOf: (text: string) => number): number {
  const widest = Math.max(0, ...captions.map((caption) => roomFor(caption, widthOf)));
  return widest === 0 ? 0 : Math.ceil(widest) + 2;
}

let canvas: CanvasRenderingContext2D | null | undefined;

/**
 * What the captions on a page need at 12px, in the font they are drawn in, or nothing when the
 * browser cannot say.
 */
export function roomNeeded(captions: readonly HTMLElement[]): number {
  const sample = captions[0];
  if (!sample) return 0;
  canvas ??= document.createElement('canvas').getContext('2d');
  if (!canvas) return 0;
  const style = getComputedStyle(sample);
  const context = canvas;
  context.font = `${style.fontWeight} ${CAPTION_LEAST_PX}px ${style.fontFamily}`;
  return roomForAll(
    captions.map((caption) => caption.textContent ?? ''),
    (text) => context.measureText(text).width,
  );
}
