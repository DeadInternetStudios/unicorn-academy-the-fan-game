import { COLORS, css, darken, lighten, type RGB } from '../../engine/color';
import { clamp } from '../../engine/ease';
import { glowAt } from '../../engine/paint';
import { BURST, type Obstacle, SURFACE } from './obstacles';
import { hash } from './sky';
import type { Track } from './track';

/**
 * What the obstacles look like. Each sits on the rainbow, turned along it, with its shadow lying on
 * the colours: a cloud lump of soft puffs, a gumdrop of glossy sugar, a cluster of crystals with a
 * glow. They are drawn in the world, between the rainbow and the herd, so a unicorn who leaps over
 * one is in front of it. A burst obstacle squashes flat and fades in `BURST` seconds while the
 * light flies out of it (`Effects.bump`).
 */

/** The colours a gumdrop and a crystal are made in, by their tint. None is the red of the rainbow's rim. */
const SWEETS: readonly RGB[] = [
  COLORS.pink,
  COLORS.mint,
  COLORS.sky,
  COLORS.violet,
  COLORS.gold,
  COLORS.rose,
  COLORS.cyan,
];
const GEMS: readonly RGB[] = [
  COLORS.violet,
  COLORS.blue,
  COLORS.green,
  COLORS.gold,
  COLORS.rose,
  COLORS.cyan,
  COLORS.magenta,
];

const LAVENDER: RGB = [168, 156, 214];
const MIST: RGB = [236, 230, 252];

/** Draws one obstacle of the course, in the world's units, on the picture and in the light. */
export function paintObstacle(
  g: CanvasRenderingContext2D,
  light: CanvasRenderingContext2D,
  o: Obstacle,
  track: Track,
  t: number,
): void {
  const burst = o.state === 'hit' ? clamp(o.age / BURST) : 0;
  if (burst >= 1) return;
  const y = track.heightAt(o.x) - SURFACE;
  const turn = Math.atan(track.slopeAt(o.x));
  g.save();
  g.translate(o.x, y);
  g.rotate(turn * 0.85);
  // The foot of it lies on the colours, and does not squash with the rest.
  g.fillStyle = 'rgba(54,38,96,0.2)';
  g.beginPath();
  g.ellipse(0, 3, o.half * 1.1 * (1 + burst * 0.3), 6.5, 0, 0, Math.PI * 2);
  g.fill();
  // A burst thing flattens and spreads, and goes.
  const sway = o.kind === 'gumdrop' ? Math.sin(t * 3.2 + o.id) * 0.03 : 0;
  g.scale(1 + burst * 0.5 + sway, 1 - burst * 0.7 - sway);
  g.globalAlpha = (1 - burst) * (1 - burst);
  switch (o.kind) {
    case 'cloud':
      paintCloud(g, o, t);
      break;
    case 'gumdrop':
      paintGumdrop(g, o);
      break;
    case 'crystal':
      paintCrystals(g, o, t);
      break;
  }
  g.restore();
  g.globalAlpha = 1;
  if (o.kind === 'crystal') {
    const gem = GEMS[o.tint % GEMS.length]!;
    glowAt(light, o.x, y - o.height * 0.55, 96, gem, 0.34 * (1 - burst));
  } else {
    glowAt(light, o.x, y - o.height * 0.5, 84, MIST, 0.16 * (1 - burst));
  }
}

/** A lump of cloud: five puffs, white at the top and lavender where it sits. */
function paintCloud(g: CanvasRenderingContext2D, o: Obstacle, t: number): void {
  const k = o.half / 34;
  const bob = Math.sin(t * 2.1 + o.id * 1.7) * 1.2;
  const puffs: readonly (readonly [number, number, number])[] = [
    [-21, -11, 12.5],
    [-8, -19, 14.5],
    [8, -17, 14],
    [21, -10.5, 11.5],
    [0, -10, 15],
  ];
  const fill = g.createLinearGradient(0, -o.height - 6, 0, 2);
  fill.addColorStop(0, css(COLORS.white));
  fill.addColorStop(0.55, css(MIST));
  fill.addColorStop(1, css(darken(LAVENDER, 0.1)));
  g.translate(0, bob);
  g.beginPath();
  for (const [x, y, r] of puffs) {
    g.moveTo((x + r) * k, y * k);
    g.arc(x * k, y * k, r * k, 0, Math.PI * 2);
  }
  g.lineJoin = 'round';
  g.strokeStyle = css(darken(LAVENDER, 0.34), 0.95);
  g.lineWidth = 4.6;
  g.stroke();
  g.fillStyle = fill;
  g.fill();
  // The light on the top left of each puff, and a shade where they meet the rainbow.
  g.fillStyle = css(COLORS.white, 0.8);
  for (const [x, y, r] of puffs.slice(0, 4)) {
    g.beginPath();
    g.ellipse((x - r * 0.28) * k, (y - r * 0.32) * k, r * 0.42 * k, r * 0.3 * k, -0.5, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = css(LAVENDER, 0.4);
  g.beginPath();
  g.ellipse(0, -3.5, o.half * 0.8, 4.5, 0, 0, Math.PI * 2);
  g.fill();
}

/** A gumdrop: a dome of sugar in one colour, glossy, with specks of sugar on it. */
function paintGumdrop(g: CanvasRenderingContext2D, o: Obstacle): void {
  const color = SWEETS[o.tint % SWEETS.length]!;
  const w = o.half;
  const h = o.height;
  const body = g.createLinearGradient(-w * 0.6, -h, w * 0.5, 0);
  body.addColorStop(0, css(lighten(color, 0.55)));
  body.addColorStop(0.5, css(color));
  body.addColorStop(1, css(darken(color, 0.28)));
  g.beginPath();
  g.moveTo(-w, 0);
  g.bezierCurveTo(-w, -h * 0.55, -w * 0.62, -h, 0, -h);
  g.bezierCurveTo(w * 0.62, -h, w, -h * 0.55, w, 0);
  g.bezierCurveTo(w * 0.5, 4, -w * 0.5, 4, -w, 0);
  g.closePath();
  g.lineJoin = 'round';
  g.strokeStyle = css(darken(color, 0.5), 0.9);
  g.lineWidth = 3.4;
  g.stroke();
  g.fillStyle = body;
  g.fill();
  // The speck of sugar.
  g.fillStyle = css(COLORS.white, 0.7);
  for (let i = 0; i < 9; i++) {
    const a = hash(o.id, i * 2 + 1) * Math.PI;
    const r = 0.25 + hash(o.id, i * 2 + 2) * 0.62;
    const sx = Math.cos(a + Math.PI) * w * r * 0.92;
    const sy = -Math.sin(a) * h * r * 0.9 - 3;
    g.beginPath();
    g.arc(sx, sy, 1.15 + hash(o.id, i + 30) * 0.7, 0, Math.PI * 2);
    g.fill();
  }
  // The gloss.
  g.fillStyle = css(COLORS.white, 0.62);
  g.beginPath();
  g.ellipse(-w * 0.38, -h * 0.66, w * 0.2, h * 0.14, -0.7, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = css(COLORS.white, 0.45);
  g.beginPath();
  g.arc(-w * 0.1, -h * 0.84, 2.4, 0, Math.PI * 2);
  g.fill();
}

/** Three crystals leaning out of one foot, a light face and a dark face to each, with a glint. */
function paintCrystals(g: CanvasRenderingContext2D, o: Obstacle, t: number): void {
  const color = GEMS[o.tint % GEMS.length]!;
  const k = o.height / 44;
  const shards: readonly (readonly [number, number, number, number])[] = [
    [-13, 0.7, -0.26, 15],
    [13, 0.62, 0.3, 14],
    [0, 1, 0.02, 18],
  ];
  g.lineJoin = 'round';
  for (const [x, rise, lean, w] of shards) {
    const h = 44 * k * rise;
    g.save();
    g.translate(x * k, 0);
    g.rotate(lean);
    const half = (w * k) / 2;
    const shoulder = -h * 0.72;
    g.beginPath();
    g.moveTo(-half, 0);
    g.lineTo(-half, shoulder);
    g.lineTo(0, -h);
    g.lineTo(half, shoulder);
    g.lineTo(half, 0);
    g.closePath();
    g.strokeStyle = css(darken(color, 0.55), 0.95);
    g.lineWidth = 3.2;
    g.stroke();
    g.fillStyle = css(lighten(color, 0.4));
    g.fill();
    // The dark face, and the bright edge between them.
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(0, -h);
    g.lineTo(half, shoulder);
    g.lineTo(half, 0);
    g.closePath();
    g.fillStyle = css(darken(color, 0.12));
    g.fill();
    g.strokeStyle = css(COLORS.white, 0.8);
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(-half * 0.55, -h * 0.12);
    g.lineTo(-half * 0.55, shoulder + 3);
    g.stroke();
    g.restore();
  }
  // The glint on the tallest one's tip.
  const glint = 0.5 + 0.5 * Math.sin(t * 5 + o.id);
  glowAt(g, 0, -44 * k * 0.98, 16 + glint * 8, COLORS.white, 0.55 + glint * 0.35, 'spark');
}
