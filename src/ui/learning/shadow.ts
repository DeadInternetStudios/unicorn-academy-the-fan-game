/**
 * The shadow of a picture, for a place in a book that is waiting for it. It is the picture's own
 * shape filled with a dark shade of the colour that picture has most of, so a shadow that is green
 * is a green thing, and a page of them is a page of different guesses and not of one grey shape.
 */

/** A shade as red, green and blue, each 0 to 255. */
export type Shade = readonly [red: number, green: number, blue: number];

/** The shade of a picture that has no colour to speak of: the book's own dark violet. */
export const NEUTRAL_SHADE: Shade = [74, 62, 112];

/** How dark every shade is, as lightness, so a shadow always stands out from the pale window it sits in. */
const LIGHTNESS = 0.3;
/** How little colour a shade has at the least and at the most, as saturation. */
const SATURATION = { least: 0.22, most: 0.66 } as const;
/** A pixel with less colour than this has no hue worth the name: white, grey and black. */
const GREY = 0.12;
/** The average colour of a picture at which its shade has all the colour a shade has. */
const VIVID = 0.35;

/** The colour at `hue` (radians), `saturation` and `lightness`. */
function hsl(hue: number, saturation: number, lightness: number): Shade {
  const degrees = ((hue * 180) / Math.PI + 360) % 360;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const second = chroma * (1 - Math.abs(((degrees / 60) % 2) - 1));
  const base = lightness - chroma / 2;
  const [r, g, b] =
    degrees < 60
      ? [chroma, second, 0]
      : degrees < 120
        ? [second, chroma, 0]
        : degrees < 180
          ? [0, chroma, second]
          : degrees < 240
            ? [0, second, chroma]
            : degrees < 300
              ? [second, 0, chroma]
              : [chroma, 0, second];
  return [Math.round((r! + base) * 255), Math.round((g! + base) * 255), Math.round((b! + base) * 255)];
}

/**
 * The dark shade a picture's shadow is filled with, from its pixels as a canvas gives them (red,
 * green, blue and alpha in turn). The hue is the one the picture has most of, each pixel counting
 * for as much as it has colour, so a white unicorn is the colour of her mane and a gold one the
 * colour of her coat. How much colour the whole picture has decides how much the shade keeps.
 */
export function shadeOf(pixels: ArrayLike<number>): Shade {
  let solid = 0;
  let colour = 0;
  let sin = 0;
  let cos = 0;
  let weight = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3]! < 128) continue;
    const r = pixels[i]! / 255;
    const g = pixels[i + 1]! / 255;
    const b = pixels[i + 2]! / 255;
    const high = Math.max(r, g, b);
    const chroma = high - Math.min(r, g, b);
    solid += 1;
    colour += chroma;
    if (chroma < GREY) continue;
    const sixths = high === r ? ((g - b) / chroma) % 6 : high === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
    const hue = sixths * (Math.PI / 3);
    sin += Math.sin(hue) * chroma;
    cos += Math.cos(hue) * chroma;
    weight += chroma;
  }
  if (solid === 0 || weight === 0) return NEUTRAL_SHADE;
  const vivid = Math.min(1, colour / solid / VIVID);
  return hsl(Math.atan2(sin, cos), SATURATION.least + (SATURATION.most - SATURATION.least) * vivid, LIGHTNESS);
}

const shadows = new Map<string, Promise<string | null>>();

async function draw(picture: string): Promise<string | null> {
  try {
    const image = new Image();
    image.src = picture;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!(width > 0 && height > 0)) return null;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const paint = canvas.getContext('2d', { willReadFrequently: true });
    if (!paint) return null;
    paint.drawImage(image, 0, 0);
    const [r, g, b] = shadeOf(paint.getImageData(0, 0, width, height).data);
    // Over what is drawn and nowhere else, so the edge of the shape is the edge of the picture.
    paint.globalCompositeOperation = 'source-in';
    paint.fillStyle = `rgb(${r} ${g} ${b})`;
    paint.fillRect(0, 0, width, height);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

/**
 * The shadow of a picture, as an image address, or `null` when the picture cannot be read. A
 * picture is only drawn once, however many places ask for its shadow.
 */
export function castShadow(picture: string): Promise<string | null> {
  let shadow = shadows.get(picture);
  if (!shadow) {
    shadow = draw(picture);
    shadows.set(picture, shadow);
  }
  return shadow;
}

/**
 * Turns `image`, which shows `picture`, into that picture's shadow once the shadow is drawn, and
 * says so on the image, where the stylesheet keeps it out of sight until it is the shadow or known
 * not to be able to be.
 */
export function shadowIn(image: HTMLImageElement, picture: string): void {
  void castShadow(picture).then((shadow) => {
    if (shadow) image.src = shadow;
    image.dataset.shade = shadow ? 'cast' : 'plain';
  });
}
