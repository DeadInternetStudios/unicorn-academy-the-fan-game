import { unicornFacingFor } from '../shared/compass';
import type { UnicornId, Vec2 } from '../shared/ids';
import { clamp } from '../shared/math';
import { CONFIG } from './config';
import { copy, dist, lerp } from './geometry';
import { animate, effect, setState, unicornList } from './ops';
import type { Hop, UnicornActor, World } from './types';

/**
 * Hopping across a river. Its water is out of bounds, so no one walks it: a unicorn at the edge of a
 * bank or a stone leaps to the next stone and lands on it, and a stone holds one unicorn at a time.
 * The leap is a straight line over the ground and an arch above it, and the unicorn is in the air
 * for as long as it takes. Nothing else moves it then.
 *
 * Who is on a stone is read from where everyone is, and from where whoever is in the air is going,
 * so there is no list of who holds what to keep true.
 */

/** How long a hop of this length lasts, in seconds. */
export const hopSeconds = (length: number): number =>
  clamp(length / CONFIG.hop.speed, CONFIG.hop.least, CONFIG.hop.most);

/** How high the middle of a hop of this length is above the ground: the longer, the higher. */
const hopApex = (length: number): number =>
  CONFIG.hop.lowest + (CONFIG.hop.height - CONFIG.hop.lowest) * clamp(length / CONFIG.hop.reach, 0, 1);

/** How far a unicorn in this hop is above the ground at `time`, in world units. */
export function hopLift(hop: Pick<Hop, 't0' | 't1' | 'apex'>, time: number): number {
  const u = clamp((time - hop.t0) / (hop.t1 - hop.t0), 0, 1);
  return hop.apex * 4 * u * (1 - u);
}

/**
 * The stones that a unicorn is on, or is in the air on its way to, and who. `except` is left out,
 * so a unicorn is not kept off the stone it stands on.
 */
export function stonesTaken(world: World, except?: UnicornActor): Map<number, UnicornId> {
  const taken = new Map<number, UnicornId>();
  if (!world.nav.hasStones) return taken;
  for (const u of unicornList(world)) {
    if (u === except) continue;
    const stone = u.hop ? u.hop.stone : world.nav.stoneAt(u.pos);
    if (stone >= 0) taken.set(stone, u.id);
  }
  return taken;
}

/**
 * What a search for `actor`'s route is given on a map of stones: the stones that someone else is on,
 * which the route keeps off if it can. Undefined on a map without stones, where the route walks.
 */
export function routeStones(world: World, actor: UnicornActor): ReadonlySet<number> | undefined {
  return world.nav.hasStones ? new Set(stonesTaken(world, actor).keys()) : undefined;
}

/** Where a search for a route from `actor` starts: on the ground, or where it lands if it is flying. */
export const departure = (actor: UnicornActor): Vec2 => actor.hop?.to ?? actor.pos;

/** Whether `actor` may land at `to`: it is not a stone that another unicorn is on or going to. */
export function landingFree(world: World, actor: UnicornActor, to: Vec2): boolean {
  const stone = world.nav.stoneAt(to);
  return stone < 0 || !stonesTaken(world, actor).has(stone);
}

/**
 * Sends `actor` into the air from where it stands to `to`. `s` is the place on the trail that a
 * follower has when it lands.
 */
export function beginHop(world: World, actor: UnicornActor, to: Vec2, s?: number): void {
  const length = dist(actor.pos, to);
  const seconds = hopSeconds(length);
  actor.hop = {
    from: copy(actor.pos),
    to: copy(to),
    stone: world.nav.stoneAt(to),
    t0: world.time,
    t1: world.time + seconds,
    apex: hopApex(length),
    ...(s === undefined ? {} : { s }),
  };
  actor.speed = length / seconds;
  flights.set(actor, flightsOf(actor) + 1);
  clearWait(actor);
  animate(actor, world, 'walk', unicornFacingFor({ x: to.x - actor.pos.x, y: to.y - actor.pos.y }, actor.facing));
}

/** How many hops each unicorn has begun. */
const flights = new WeakMap<UnicornActor, number>();

/**
 * How many hops `actor` has begun. A route searched for before one began starts from a place the
 * unicorn has left, so it is not used after one has.
 */
export const flightsOf = (actor: UnicornActor): number => flights.get(actor) ?? 0;

/** Moves everyone who is in the air, and puts down whoever has come to the end of a hop. */
export function stepAir(world: World): void {
  for (const u of unicornList(world)) {
    const hop = u.hop;
    if (!hop) continue;
    const t = (world.time - hop.t0) / (hop.t1 - hop.t0);
    if (t >= 1) {
      land(world, u, hop);
      continue;
    }
    u.pos = lerp(hop.from, hop.to, Math.max(0, t));
    animate(u, world, 'walk', u.facing);
  }
}

function land(world: World, u: UnicornActor, hop: Hop): void {
  u.hop = null;
  u.pos = copy(hop.to);
  u.speed = Math.min(u.speed, u.id === 'wildstar' ? CONFIG.speed.leader : CONFIG.speed.companion[u.id]);
  // Touching down begins a stride: it is shown for a moment before it is swapped for standing, so a
  // unicorn that hops straight on is not drawn standing for a step between the two hops.
  u.anim = { ...u.anim, startedAt: world.time };
  if (u.id === 'wildstar') world.trail.leap(hop.to);
  else if (hop.s !== undefined && u.state.kind === 'following') u.state.s = hop.s;
  if (hop.stone >= 0) effect(world, 'stone-glint', hop.to, 0.8);
}

/**
 * The place to hop to from where `actor` stands, going the way `heading` points: the stone or the
 * bank in front of it, within reach, that no one is on. Null when there is none, which is nearly
 * everywhere.
 */
export function hopToward(world: World, actor: UnicornActor, heading: Vec2): Vec2 | null {
  const taken = stonesTaken(world, actor);
  let best: { at: Vec2; score: number } | null = null;
  for (const t of world.nav.hopTargets(actor.pos, CONFIG.hop.reach)) {
    if (t.stone >= 0 && taken.has(t.stone)) continue;
    const d = dist(actor.pos, t.at);
    if (d < 1) continue;
    const ahead = ((t.at.x - actor.pos.x) * heading.x + (t.at.y - actor.pos.y) * heading.y) / d;
    if (ahead < CONFIG.hop.cone) continue;
    const score = ahead - d / 2000;
    if (!best || score > best.score) best = { at: t.at, score };
  }
  return best?.at ?? null;
}

/** When each unicorn that is waiting for a stone to be free began to. */
const waiting = new WeakMap<UnicornActor, number>();

/** How long, in seconds, `actor` has been waiting for a stone, counting from now if it just began. */
export function waitedFor(world: World, actor: UnicornActor): number {
  const since = waiting.get(actor) ?? world.time;
  waiting.set(actor, since);
  return world.time - since;
}

export function clearWait(actor: UnicornActor): void {
  waiting.delete(actor);
}

/**
 * Asks whoever is on `stone` to make room by hopping to a stone or a bank beside it that is free,
 * the one farthest from `awayFrom`. When there is none beside it, the ones beside it are asked to
 * move on first, and so on down a line of stones, the one at the free end first, so that each lands
 * where the one before it left. A follower that moves goes back to its place in the herd from there.
 * The leader is never asked. True when someone moved.
 */
export function makeWay(world: World, stone: number, awayFrom: Vec2): boolean {
  const taken = stonesTaken(world);
  const holderOf = (s: number): UnicornActor | undefined => {
    const id = taken.get(s);
    const u = id ? world.unicorns[id] : undefined;
    return u && !u.hop && u.id !== 'wildstar' && u.state.kind === 'following' ? u : undefined;
  };
  // For each stone on the way: the one it was reached from, and the place on it that was hopped to.
  const reached = new Map<number, { from: number; at: Vec2 }>();
  let layer = [stone];
  for (let depth = 0; depth < CONFIG.hop.chain && layer.length > 0; depth++) {
    let best: { from: number; at: Vec2; away: number } | null = null;
    const next: number[] = [];
    for (const s of layer) {
      const holder = holderOf(s);
      if (!holder) continue;
      for (const t of world.nav.hopTargets(holder.pos, CONFIG.hop.reach)) {
        if (t.stone === stone || reached.has(t.stone)) continue;
        if (t.stone < 0 || !taken.has(t.stone)) {
          const away = dist(t.at, awayFrom);
          if (!best || away > best.away) best = { from: s, at: t.at, away };
        } else {
          reached.set(t.stone, { from: s, at: t.at });
          next.push(t.stone);
        }
      }
    }
    if (best) {
      // The free end moves first, then each one back along the line, onto the stone just left.
      const moves: [UnicornActor, Vec2][] = [];
      for (let s = best.from, at = best.at; ; ) {
        const holder = holderOf(s);
        if (!holder) return false;
        moves.push([holder, at]);
        const back = reached.get(s);
        if (!back) break;
        s = back.from;
        at = back.at;
      }
      for (const [holder, to] of moves) {
        setState(world, holder, { kind: 'recovering', repathAt: world.time, stalls: 0 });
        beginHop(world, holder, to);
      }
      return true;
    }
    layer = next;
  }
  return false;
}
