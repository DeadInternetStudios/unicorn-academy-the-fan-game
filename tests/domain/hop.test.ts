import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../src/domain/config';
import { hopLift, stonesTaken } from '../../src/domain/hop';
import { isHop, NO_STONES } from '../../src/domain/nav/nav';
import { unicornList } from '../../src/domain/ops';
import { toSave } from '../../src/domain/snapshot';
import type { Hop, World } from '../../src/domain/types';
import { dispatch, drainEvents } from '../../src/domain/world';
import type { UnicornId } from '../../src/shared/ids';
import { ALL, CREEK_SHORES, CREEK_STONES, creek, distance, hold, leaderOf, makeWorld, run, teleport } from './fixtures';

const WEST = { x: 740, y: 880 };
const EAST = { x: 1400, y: 880 };
/** Far enough along the east bank for a herd of four to be all on it, and the same on the west. */
const FAR_EAST = { x: 1990, y: 880 };
const FAR_WEST = { x: 60, y: 880 };

let commandId = 0;
const goTo = (world: World, destination: { x: number; y: number }): void =>
  dispatch(world, { type: 'move', commandId: `m${++commandId}`, destination });

/** What happened to each unicorn that took to the air. */
interface Flights {
  /** The stone, or -1 for a bank, that each hop was to, in order, for each unicorn. */
  landings: Record<string, number[]>;
  /** The most that were on stones at once, in the air or not. */
  busiest: number;
  /** Followers that had to be put back on the trail. */
  relocated: number;
}

/** Runs until `done`, or `seconds` have passed, watching the hops. */
function watch(world: World, seconds: number, done: () => boolean = () => false): Flights {
  const flights: Flights = { landings: {}, busiest: 0, relocated: 0 };
  // One that lands and takes off in the same step is in a new hop, not still in the old.
  const last = new Map<UnicornId, Hop>();
  for (let i = 0, n = Math.round(seconds * CONFIG.stepHz); i < n && !done(); i++) {
    run(world, CONFIG.step);
    flights.relocated += drainEvents(world).filter((e) => e.type === 'companion-relocated').length;
    for (const u of unicornList(world)) {
      if (u.hop && last.get(u.id) !== u.hop) {
        const landed = flights.landings[u.id] ?? [];
        landed.push(u.hop.stone);
        flights.landings[u.id] = landed;
      }
      if (u.hop) last.set(u.id, u.hop);
      else last.delete(u.id);
    }
    flights.busiest = Math.max(flights.busiest, stonesTaken(world).size);
  }
  return flights;
}

const arrived = (world: World) => () => world.leader.phase === 'idle' && world.time > 0.5;

describe('the stones of a creek, to the search for a route', () => {
  const world = makeWorld({ map: creek(), recruited: [] });
  const { nav } = world;

  it('knows each stone as a place to stand that has hops leading on from it', () => {
    expect(nav.hasStones).toBe(true);
    for (let i = 0; i < CREEK_STONES.length; i++) {
      expect(nav.isWalkable(nav.stoneMiddle(i), 2)).toBe(true);
      expect(nav.hopsFrom(i).length).toBeGreaterThan(0);
      expect(nav.stoneAt(nav.stoneMiddle(i))).toBe(i);
    }
    expect(nav.stoneAt(WEST)).toBe(-1);
  });

  it('finds no way across on foot, because the water in between is solid', () => {
    expect(nav.findPath(WEST, EAST)).toBeNull();
  });

  it('finds the way across by hops when it is allowed them, and marks where each one lands', () => {
    const path = nav.findPath(WEST, EAST, NO_STONES)!;
    const hops = path.filter(isHop);
    expect(hops.map((p) => nav.stoneAt(p))).toEqual([expect.any(Number), expect.any(Number), -1]);
    expect(hops[0]).toMatchObject({ y: path[0]!.y });
    // The place to hop from is a place to walk to: the waypoint before a landing is not one.
    expect(isHop(path[0]!)).toBe(false);
    expect(path[path.length - 1]).toMatchObject(EAST);
  });

  it('goes round by the other lane when the stones of one are taken, if it can', () => {
    const lane = (path: readonly { x: number; y: number }[]) => path.filter(isHop).map((p) => nav.stoneAt(p));
    const first = lane(nav.findPath(WEST, EAST, NO_STONES)!);
    const round = lane(nav.findPath(WEST, EAST, new Set(first.filter((s) => s >= 0)))!);
    expect(round.filter((s) => s >= 0)).toHaveLength(2);
    expect(round.filter((s) => first.includes(s) && s >= 0)).toEqual([]);
  });

  it('goes through them, rather than nowhere, when every way is taken', () => {
    expect(nav.findPath(WEST, EAST, new Set([0, 1, 2, 3]))).toBeNull();
    expect(nav.findPath(WEST, EAST, NO_STONES)).not.toBeNull();
  });
});

describe('hopping a creek', () => {
  it('takes Wildstar across by hops, stone to stone, and never on her feet in the water', () => {
    const world = makeWorld({ map: creek(), recruited: [] });
    goTo(world, EAST);
    const flights = watch(world, 20, arrived(world));
    // Every step was checked for standing in the water, which would have thrown.
    expect(flights.landings.wildstar).toHaveLength(3);
    const [a, b, bank] = flights.landings.wildstar!;
    expect(a).toBeGreaterThanOrEqual(0);
    expect(b).toBeGreaterThanOrEqual(0);
    expect(a).not.toBe(b);
    expect(bank).toBe(-1);
    expect(distance(leaderOf(world).pos, EAST)).toBeLessThan(40);
    expect(world.time).toBeLessThan(8);
  });

  it('is in the air for a moment that is longer for a longer hop, and up on an arch', () => {
    const world = makeWorld({ map: creek(), recruited: [] });
    goTo(world, EAST);
    const lifts: number[] = [];
    const lasted = new Set<Hop>();
    for (let i = 0; i < 20 * CONFIG.stepHz && !(world.time > 0.5 && world.leader.phase === 'idle'); i++) {
      run(world, CONFIG.step);
      const hop = leaderOf(world).hop;
      if (hop) {
        lifts.push(hopLift(hop, world.time));
        lasted.add(hop);
      }
    }
    expect(lasted.size).toBe(3);
    for (const hop of lasted) {
      expect(hop.t1 - hop.t0).toBeGreaterThanOrEqual(CONFIG.hop.least - 1e-9);
      expect(hop.t1 - hop.t0).toBeLessThanOrEqual(CONFIG.hop.most + 1e-9);
    }
    expect(Math.max(...lifts)).toBeGreaterThan(CONFIG.hop.lowest * 0.8);
    expect(Math.max(...lifts)).toBeLessThanOrEqual(CONFIG.hop.height + 1e-9);
    expect(hopLift({ t0: 0, t1: 1, apex: 40 }, 0)).toBe(0);
    expect(hopLift({ t0: 0, t1: 1, apex: 40 }, 0.5)).toBe(40);
    expect(hopLift({ t0: 0, t1: 1, apex: 40 }, 1)).toBe(0);
  });

  it('takes the herd across, with one unicorn to a stone at every step', () => {
    const world = makeWorld({ map: creek(), recruited: ['leaf', 'glacier', 'river'] });
    goTo(world, FAR_EAST);
    // `run` stops at once if two are on one stone, or one is in the water on its feet.
    const flights = watch(world, 40, () => unicornList(world).every((u) => u.pos.x > 1250 && !u.hop));
    for (const u of unicornList(world)) {
      expect(u.pos.x, u.id).toBeGreaterThan(1250);
      expect(flights.landings[u.id], u.id).toHaveLength(3);
    }
    expect(flights.busiest).toBeGreaterThanOrEqual(1);
    expect(flights.relocated).toBe(0);
  });

  it('leaves a herd longer than the creek standing on its stones, one each, behind her', () => {
    // They stand where they follow her, a gap apart along the way she went.
    const world = makeWorld({ map: creek(), recruited: ALL.filter((id) => id !== 'wildstar') });
    goTo(world, EAST);
    const flights = watch(world, 20);
    expect(flights.relocated).toBe(0);
    const onStones = unicornList(world).filter((u) => world.nav.stoneAt(u.pos) >= 0);
    expect(onStones.length).toBeGreaterThan(0);
    expect(new Set(onStones.map((u) => world.nav.stoneAt(u.pos))).size).toBe(onStones.length);
    // And when she goes on, so do they, over the rest of the way.
    goTo(world, FAR_EAST);
    watch(world, 40, () => unicornList(world).every((u) => u.pos.x > 1250 && !u.hop));
    for (const u of unicornList(world)) expect(u.pos.x, u.id).toBeGreaterThan(1250);
  });

  it('brings the herd back over the way it came, and across again', () => {
    const world = makeWorld({ map: creek(), recruited: ['leaf', 'glacier', 'river'] });
    for (const to of [FAR_EAST, FAR_WEST, FAR_EAST]) {
      goTo(world, to);
      const side = (x: number) => Math.sign(x - 1040) === Math.sign(to.x - 1040);
      const flights = watch(world, 60, () => unicornList(world).every((u) => side(u.pos.x) && !u.hop));
      expect(flights.relocated).toBe(0);
      for (const u of unicornList(world)) expect(side(u.pos.x), `${u.id} at ${u.pos.x}`).toBe(true);
    }
  });

  it('keeps her off a stone that someone is on, and goes by the other lane', () => {
    const world = makeWorld({ map: creek(), recruited: ['leaf'] });
    const { nav } = world;
    const leaf = world.unicorns.leaf!;
    const taken = nav.stoneAt(nav.hopTargets({ x: 800, y: 768 }, CONFIG.hop.reach)[0]!.at);
    leaf.pos = { ...nav.stoneMiddle(taken) };
    leaf.prev = { ...leaf.pos };
    expect(stonesTaken(world).get(taken)).toBe('leaf');
    goTo(world, EAST);
    run(world, CONFIG.step * 2);
    const route = leaderOf(world)
      .path!.filter(isHop)
      .map((p) => nav.stoneAt(p));
    expect(route.length).toBeGreaterThan(0);
    expect(route).not.toContain(taken);
  });

  it('moves a line of them on, the one at the free end first, when the stone she wants has no free one beside it', () => {
    // Every stone is taken, and the one in her way has no bank to hop to: the east bank is only
    // reached from the last stone, whose holder has to go first, and the one in her way takes its
    // stone.
    const shores = CREEK_SHORES.filter((q) => q.stone !== 1);
    const world = makeWorld({ map: creek(CREEK_STONES, shores), recruited: ['leaf', 'glacier', 'river'] });
    const { nav } = world;
    const put = (id: UnicornId, stone: number): void => teleport(world, id, { ...nav.stoneMiddle(stone) });
    put('wildstar', 0);
    put('leaf', 1);
    put('river', 2);
    put('glacier', 3);
    expect([...stonesTaken(world).keys()].sort()).toEqual([0, 1, 2, 3]);
    goTo(world, EAST);
    const flights = watch(world, 30, arrived(world));
    expect(flights.landings.glacier?.[0], 'the last one goes to the bank first').toBe(-1);
    expect(flights.landings.leaf?.[0], 'and the one in her way takes its stone').toBe(3);
    expect(flights.landings.wildstar?.[0]).toBe(1);
    expect(flights.relocated).toBe(0);
    expect(flights.busiest).toBeLessThanOrEqual(4);
    expect(leaderOf(world).pos.x).toBeGreaterThan(1250);
  });

  it('does not let a held finger walk into the water, and hops to the stone ahead from the bank', () => {
    const world = makeWorld({ map: creek(), recruited: [] });
    teleport(world, 'wildstar', { x: 780, y: 768 });
    let aloft = 0;
    hold(world, { x: 1, y: 0 }, 4, () => {
      if (leaderOf(world).hop) aloft++;
    });
    expect(aloft).toBeGreaterThan(0);
    expect(leaderOf(world).pos.x).toBeGreaterThan(900);
    expect(world.leader.phase).toBe('steering');
  });

  it('is saved, in the air, where she lands', () => {
    const world = makeWorld({ map: creek(), recruited: [] });
    goTo(world, EAST);
    for (let i = 0; i < 6 * CONFIG.stepHz && !leaderOf(world).hop; i++) run(world, CONFIG.step);
    const hop = leaderOf(world).hop!;
    expect(hop).not.toBeNull();
    expect(toSave(world, 'saved').wildstar.position).toEqual(hop.to);
  });
});
