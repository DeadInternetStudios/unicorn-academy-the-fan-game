import type { MapId, Vec2 } from '../shared/ids';
import { clamp } from '../shared/math';

/**
 * Pointing the way. When a way out is off the screen, a bubble sits at the edge of the screen on
 * the line toward it, so a child who has wandered off can see which way to go and tap it to be
 * taken there. This is only the geometry: where the bubbles go, and which of them show. The DOM
 * layer draws them.
 */

export interface ExitSpot {
  portalId: string;
  /** Where the way out leads. */
  mapId: MapId;
  /** Where its marker hovers, in the world. */
  at: Vec2;
  /** A way that is shown ahead of nearer ones when there are more ways than bubbles. */
  main?: boolean;
}

export interface Screen {
  w: number;
  h: number;
}

/**
 * How far in from each edge of the screen a bubble is kept, in CSS pixels, so it clears the buttons
 * and the notch.
 */
export interface Inset {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * A button in the top left corner of the screen: how far its right side and its lower side are from
 * the top left of the screen, in CSS pixels, with the room a bubble needs round it added. Only
 * those two sides matter, since the button sits in the corner.
 */
export interface Corner {
  right: number;
  bottom: number;
}

/**
 * Where a bubble may sit: the screen, how far in from its edges a bubble is kept, and the buttons in
 * the corner, which a bubble should neither hide behind nor cover. A bubble keeps to the walls of
 * the rectangle the inset leaves, which is a loop round the screen, and where a button covers the
 * wall at the place a bubble would go, it goes to the nearest place along the wall that no button
 * covers, which is under the button or beside it, whichever is the shorter way.
 */
export interface Room {
  screen: Screen;
  inset: Inset;
  avoid: readonly Corner[];
}

/** The four walls of the rectangle a bubble keeps to, in CSS pixels from the top left of the screen. */
interface Walls {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const wallsOf = ({ screen, inset }: Room): Walls => ({
  left: inset.left,
  right: screen.w - inset.right,
  top: inset.top,
  bottom: screen.h - inset.bottom,
});

/**
 * Bubbles closer than this to one already placed would sit on top of each other, so a bubble keeps
 * this far from the ones before it.
 */
const APART = 64;

/**
 * Whether a bubble with its middle at (`x`, `y`) would be on one of the buttons, or on a bubble
 * that is already in the `crowd`.
 */
const blocked = (room: Room, crowd: readonly Vec2[], x: number, y: number): boolean =>
  room.avoid.some((part) => x < part.right && y < part.bottom) ||
  crowd.some((other) => Math.hypot(other.x - x, other.y - y) < APART);

/** How far along the loop of the walls, clockwise from the top left corner, a point on them is. */
function distanceAlong(walls: Walls, at: Vec2): number {
  const across = walls.right - walls.left;
  const down = walls.bottom - walls.top;
  if (Math.abs(at.y - walls.top) < 1e-6) return at.x - walls.left;
  if (Math.abs(at.x - walls.right) < 1e-6) return across + at.y - walls.top;
  if (Math.abs(at.y - walls.bottom) < 1e-6) return across + down + walls.right - at.x;
  return 2 * across + down + walls.bottom - at.y;
}

/** The point `distance` along the loop of the walls, going on past the top left corner round to the start. */
function pointAlong(walls: Walls, distance: number, out: Vec2): void {
  const across = walls.right - walls.left;
  const down = walls.bottom - walls.top;
  const loop = 2 * (across + down);
  let d = ((distance % loop) + loop) % loop;
  if (d <= across) {
    out.x = walls.left + d;
    out.y = walls.top;
    return;
  }
  d -= across;
  if (d <= down) {
    out.x = walls.right;
    out.y = walls.top + d;
    return;
  }
  d -= down;
  if (d <= across) {
    out.x = walls.right - d;
    out.y = walls.bottom;
    return;
  }
  d -= across;
  out.x = walls.left;
  out.y = walls.bottom - d;
}

/**
 * The place nearest to `at` along the walls, going either way round, that no button covers and no
 * bubble in the `crowd` is on. A place that is free is its own nearest. Nowhere, when every place
 * on the walls is taken.
 */
function clearOf(at: Vec2, room: Room, crowd: readonly Vec2[]): Vec2 | null {
  if (!blocked(room, crowd, at.x, at.y)) return at;
  const walls = wallsOf(room);
  const loop = 2 * (walls.right - walls.left + walls.bottom - walls.top);
  const from = distanceAlong(walls, at);
  const there: Vec2 = { x: 0, y: 0 };
  for (let step = 1; step <= loop / 2; step += 1) {
    pointAlong(walls, from + step, there);
    if (!blocked(room, crowd, there.x, there.y)) return { ...there };
    pointAlong(walls, from - step, there);
    if (!blocked(room, crowd, there.x, there.y)) return { ...there };
  }
  return null;
}

/**
 * A point moved off the buttons: out through the nearer of the two sides of a button that are free,
 * and back inside the walls. For a bubble that hovers over something and is kept in the room
 * rather than on its walls.
 */
function pushedOff(at: Vec2, room: Room): Vec2 {
  let { x, y } = at;
  for (let tries = 0; tries <= room.avoid.length; tries += 1) {
    const part = room.avoid.find((p) => x < p.right && y < p.bottom);
    if (!part) break;
    if (part.right - x <= part.bottom - y) x = part.right;
    else y = part.bottom;
  }
  const walls = wallsOf(room);
  return { x: clamp(x, walls.left, walls.right), y: clamp(y, walls.top, walls.bottom) };
}

/**
 * The button for looking at the whole of something near: what it is called, and whether the camera
 * is already standing back.
 */
export interface SurveyOffer {
  word: string;
  active: boolean;
}

/** The button that takes the herd out of where she is in one tap: what it says. */
export interface WayOutOffer {
  label: string;
}

export interface ExitArrow {
  portalId: string;
  mapId: MapId;
  /** The middle of the bubble on the screen, in CSS pixels. */
  x: number;
  y: number;
  /** The way it points, in radians from east, clockwise on the screen. */
  angle: number;
}

/** A marker that is this close to being on the screen needs no bubble: the child can see it. */
const SEEN_MARGIN = 20;
/**
 * How far above the thing it points at the middle of the bubble for a word hovers, in CSS pixels.
 */
const SEEK_LIFT = 44;

const onScreen = (p: Vec2, screen: Screen): boolean =>
  p.x >= SEEN_MARGIN && p.x <= screen.w - SEEN_MARGIN && p.y >= SEEN_MARGIN && p.y <= screen.h - SEEN_MARGIN;

/**
 * Where the line from the middle of the screen to a point leaves the inset rectangle, which is
 * where a bubble for that point goes, moved along the wall to the nearest place that no button
 * covers and none of the bubbles in the `crowd` is on. The middle of the screen is inside the
 * rectangle, and of its walls along the line the first one the line reaches is where it leaves.
 * The bubble points the way the point lies from where the bubble is. A point at the middle has no
 * direction, so it has no edge. Where the buttons cover every wall, which only a screen too small
 * for them comes to, a bubble is put where no other is, whatever is under it.
 */
function edgeToward(p: Vec2, room: Room, crowd: readonly Vec2[]): (Vec2 & { angle: number }) | null {
  const { screen } = room;
  const cx = screen.w / 2,
    cy = screen.h / 2;
  const { left, right, top, bottom } = wallsOf(room);
  const dx = p.x - cx,
    dy = p.y - cy;
  if (Math.hypot(dx, dy) < 1e-6) return null;
  const tx = dx > 0 ? (right - cx) / dx : dx < 0 ? (left - cx) / dx : Infinity;
  const ty = dy > 0 ? (bottom - cy) / dy : dy < 0 ? (top - cy) / dy : Infinity;
  const t = Math.max(0, Math.min(tx, ty));
  const line = { x: cx + dx * t, y: cy + dy * t };
  const at = clearOf(line, room, crowd) ?? clearOf(line, { ...room, avoid: [] }, crowd);
  return at && { x: at.x, y: at.y, angle: Math.atan2(p.y - at.y, p.x - at.x) };
}

/**
 * The bubbles to show for the ways out that are off the screen, the nearest first but a main way
 * ahead of the rest, at most `limit` of them. `toScreen` says where a world point is on the screen
 * now. The line from the middle of the screen to a marker is cut where it leaves the inset
 * rectangle, which is where its bubble goes, unless a button or a bubble that is already placed
 * is there, and then it goes to the nearest place along the wall that is clear of them. The
 * `taken` places are bubbles that are there already.
 */
export function exitArrows(
  spots: readonly ExitSpot[],
  toScreen: (p: Vec2) => Vec2,
  room: Room,
  limit = 3,
  taken: readonly Vec2[] = [],
): ExitArrow[] {
  const { screen } = room;
  const unseen = spots
    .map((spot) => ({ spot, at: toScreen(spot.at) }))
    .filter(({ at }) => !onScreen(at, screen))
    .map(({ spot, at }) => ({ spot, at, far: Math.hypot(at.x - screen.w / 2, at.y - screen.h / 2) }));
  unseen.sort((a, b) => Number(b.spot.main === true) - Number(a.spot.main === true) || a.far - b.far);
  const kept: ExitArrow[] = [];
  for (const { spot, at } of unseen) {
    if (kept.length >= limit) break;
    const edge = edgeToward(at, room, [...taken, ...kept]);
    if (edge) kept.push({ portalId: spot.portalId, mapId: spot.mapId, ...edge });
  }
  return kept;
}

/**
 * The bubble that goes with the player to a word they are looking for, and where on the screen it
 * is.
 */
export interface SeekBubble {
  /** The middle of the bubble on the screen, in CSS pixels. */
  x: number;
  y: number;
  /** The way it points, in radians from east, clockwise on the screen. */
  angle: number;
  /**
   * It hovers by the thing and points at it, which is on the screen. Otherwise it sits at the edge
   * and points the way.
   */
  over: boolean;
}

/**
 * Where the bubble for a word goes, for a thing or an exit at `at` in the world. A thing that can
 * be seen has the bubble hovering above it, pointing down. Where above would be under the buttons
 * it is moved off them, out through the nearer side, so that it keeps beside the thing and does not
 * jump. One that cannot be seen has it at the edge of the screen on the line toward it, as an exit
 * does.
 */
export function seekBubble(at: Vec2, toScreen: (p: Vec2) => Vec2, room: Room): SeekBubble {
  const p = toScreen(at);
  if (!onScreen(p, room.screen)) {
    const edge = edgeToward(p, room, []);
    if (edge) return { x: edge.x, y: edge.y, angle: edge.angle, over: false };
  }
  const walls = wallsOf(room);
  const above = { x: clamp(p.x, walls.left, walls.right), y: clamp(p.y - SEEK_LIFT, walls.top, walls.bottom) };
  return { ...pushedOff(above, room), angle: Math.PI / 2, over: true };
}
