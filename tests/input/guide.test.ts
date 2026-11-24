import { describe, expect, it } from 'vitest';
import { type Corner, type ExitSpot, exitArrows, type Room, seekBubble } from '../../src/game/guide';

const SCREEN = { w: 800, h: 400 };
const INSET = { top: 80, right: 50, bottom: 50, left: 50 };
const ROOM: Room = { screen: SCREEN, inset: INSET, avoid: [] };
/** How far apart bubbles are kept, in CSS pixels. */
const APART = 64;
/**
 * The world drawn one to one, with the camera centred at (1000, 1000), so a world point lands at
 * its offset from there.
 */
const toScreen = (p: { x: number; y: number }) => ({ x: p.x - 1000 + SCREEN.w / 2, y: p.y - 1000 + SCREEN.h / 2 });
const spot = (portalId: string, x: number, y: number): ExitSpot => ({ portalId, mapId: 'forest', at: { x, y } });

describe('pointing the way to an exit', () => {
  it('says nothing about an exit that can be seen', () => {
    expect(exitArrows([spot('near', 1100, 1050)], toScreen, ROOM)).toEqual([]);
  });

  it('puts a bubble on the edge, on the line toward an exit that is off to one side, pointing at it', () => {
    const [a] = exitArrows([spot('east', 3000, 1000)], toScreen, ROOM);
    expect(a!.x).toBeCloseTo(SCREEN.w - INSET.right);
    expect(a!.y).toBeCloseTo(SCREEN.h / 2);
    expect(a!.angle).toBeCloseTo(0);
    const [w] = exitArrows([spot('west', -2000, 1000)], toScreen, ROOM);
    expect(w!.x).toBeCloseTo(INSET.left);
    expect(Math.abs(w!.angle)).toBeCloseTo(Math.PI);
  });

  it('keeps a bubble clear of the buttons along the top and the screen edge at the bottom', () => {
    const [up] = exitArrows([spot('up', 1000, -2000)], toScreen, ROOM);
    expect(up!.y).toBeCloseTo(INSET.top);
    expect(up!.angle).toBeCloseTo(-Math.PI / 2);
    const [down] = exitArrows([spot('down', 1000, 4000)], toScreen, ROOM);
    expect(down!.y).toBeCloseTo(SCREEN.h - INSET.bottom);
    expect(down!.angle).toBeCloseTo(Math.PI / 2);
  });

  it('puts the bubble on the line between the middle of the screen and the exit, whichever corner it lies toward', () => {
    for (const [x, y] of [
      [3000, 2600],
      [-800, 2600],
      [3000, -900],
      [-800, -900],
      [1400, 5000],
    ] as const) {
      const [a] = exitArrows([spot('s', x, y)], toScreen, ROOM);
      const p = toScreen({ x, y });
      const dx = a!.x - SCREEN.w / 2,
        dy = a!.y - SCREEN.h / 2;
      expect(Math.atan2(dy, dx)).toBeCloseTo(Math.atan2(p.y - SCREEN.h / 2, p.x - SCREEN.w / 2));
      expect(a!.x).toBeGreaterThanOrEqual(INSET.left - 1e-6);
      expect(a!.x).toBeLessThanOrEqual(SCREEN.w - INSET.right + 1e-6);
      expect(a!.y).toBeGreaterThanOrEqual(INSET.top - 1e-6);
      expect(a!.y).toBeLessThanOrEqual(SCREEN.h - INSET.bottom + 1e-6);
    }
  });

  it('shows the nearest few, and moves one that would sit on another along the wall until it is clear', () => {
    const spots = [
      spot('far', 5000, 1000),
      spot('near', 2500, 1000),
      spot('mid', 1000, 3000),
      spot('north', 1000, -1500),
      spot('beside', 2600, 1010),
    ];
    // 'beside' lies where 'near' does, so it takes the next place along the east wall instead of
    // being left out, and 'north', the farthest of the four, is the one that is not shown.
    const shown = exitArrows(spots, toScreen, ROOM, 3);
    expect(shown.map((a) => a.portalId)).toEqual(['near', 'beside', 'mid']);
    const [near, beside] = shown;
    expect(Math.hypot(beside!.x - near!.x, beside!.y - near!.y)).toBeGreaterThanOrEqual(APART);
    expect(beside!.x, 'still on the east wall').toBeCloseTo(SCREEN.w - INSET.right);
    const marker = toScreen({ x: 2600, y: 1010 });
    expect(beside!.angle, 'still points at its own place').toBeCloseTo(
      Math.atan2(marker.y - beside!.y, marker.x - beside!.x),
    );
    // With room to spare, every one that is out of sight has its bubble, and none is on another.
    const all = exitArrows(spots, toScreen, ROOM, 9);
    expect(all.map((a) => a.portalId).sort()).toEqual(['beside', 'far', 'mid', 'near', 'north']);
    for (const [i, a] of all.entries())
      for (const b of all.slice(i + 1))
        expect(Math.hypot(a.x - b.x, a.y - b.y), `${a.portalId} and ${b.portalId}`).toBeGreaterThanOrEqual(APART);
  });

  it('shows a main way ahead of a nearer one when there is room for only one', () => {
    const near = spot('near', 2500, 1000);
    const far = spot('far', 1000, 4000);
    expect(exitArrows([near, far], toScreen, ROOM, 1).map((a) => a.portalId)).toEqual(['near']);
    const main = exitArrows([near, { ...far, main: true }], toScreen, ROOM, 1);
    expect(main.map((a) => a.portalId)).toEqual(['far']);
    expect('main' in main[0]!, 'the flag is for choosing, and is not passed on').toBe(false);
  });

  it('moves the bubble of a way out that would sit on a bubble that is already there along the wall until it is clear', () => {
    const spots = [spot('under', 3000, 1000), spot('other', 1000, 3000)];
    const taken = [{ x: SCREEN.w - INSET.right - 10, y: SCREEN.h / 2 + 5 }];
    const alone = exitArrows(spots, toScreen, ROOM, 3);
    expect(alone.map((a) => a.portalId)).toEqual(['under', 'other']);
    const made = exitArrows(spots, toScreen, ROOM, 3, taken);
    expect(made.map((a) => a.portalId)).toEqual(['under', 'other']);
    const [under] = made;
    expect(Math.hypot(under!.x - taken[0]!.x, under!.y - taken[0]!.y)).toBeGreaterThanOrEqual(APART);
    expect(under!.x, 'still on the east wall').toBeCloseTo(SCREEN.w - INSET.right);
    expect(made[1], 'the bubble that was clear is where it was').toEqual(alone[1]);
  });

  it('shows a bubble the moment an exit slips off the screen, and not before', () => {
    expect(exitArrows([spot('s', 1000 + SCREEN.w / 2 - 30, 1000)], toScreen, ROOM)).toEqual([]);
    expect(exitArrows([spot('s', 1000 + SCREEN.w / 2 + 40, 1000)], toScreen, ROOM)).toHaveLength(1);
  });
});

describe('pointing the way to a word the player is looking for', () => {
  const at = (x: number, y: number) => ({ x, y });

  it('hovers a little above a thing that can be seen, pointing down at it', () => {
    const b = seekBubble(at(1100, 1050), toScreen, ROOM);
    const p = toScreen(at(1100, 1050));
    expect(b.over).toBe(true);
    expect(b.x).toBeCloseTo(p.x);
    expect(b.y).toBeLessThan(p.y);
    expect(p.y - b.y).toBeGreaterThan(20);
    expect(b.angle).toBeCloseTo(Math.PI / 2);
  });

  it('keeps its place among the buttons when the thing is close to a side, and stays just under the buttons along the top, still pointing down at a thing close to the top', () => {
    const side = seekBubble(at(1000 - SCREEN.w / 2 + 25, 1000), toScreen, ROOM);
    expect(side.x).toBeCloseTo(INSET.left);
    expect(side.over).toBe(true);
    const top = seekBubble(at(1000, 1000 - SCREEN.h / 2 + 30), toScreen, ROOM);
    expect(top.over).toBe(true);
    expect(top.y).toBeCloseTo(INSET.top);
    expect(top.angle).toBeCloseTo(Math.PI / 2);
    const bottom = seekBubble(at(1000, 1000 + SCREEN.h / 2 - 30), toScreen, ROOM);
    expect(bottom.y).toBeLessThanOrEqual(SCREEN.h - INSET.bottom);
  });

  it('slides along under the buttons as a thing goes up the screen, so it never jumps', () => {
    const heights: number[] = [];
    for (let y = 300; y >= 25; y -= 1) heights.push(seekBubble(at(1000, 1000 - SCREEN.h / 2 + y), toScreen, ROOM).y);
    for (let i = 1; i < heights.length; i++)
      expect(Math.abs(heights[i]! - heights[i - 1]!), `step ${i}`).toBeLessThanOrEqual(1 + 1e-9);
    expect(heights.at(-1)).toBeCloseTo(INSET.top);
  });

  it('sits at the edge on the line toward a thing that cannot be seen, as the bubble for a way out does', () => {
    const [arrow] = exitArrows([spot('s', 3000, 2600)], toScreen, ROOM);
    const b = seekBubble(at(3000, 2600), toScreen, ROOM);
    expect(b.over).toBe(false);
    expect(b.x).toBeCloseTo(arrow!.x);
    expect(b.y).toBeCloseTo(arrow!.y);
    expect(b.angle).toBeCloseTo(arrow!.angle);
  });

  it('is never off the screen or under the buttons, wherever the thing is', () => {
    for (let x = -3000; x <= 5000; x += 410) {
      for (let y = -3000; y <= 5000; y += 410) {
        const b = seekBubble(at(x, y), toScreen, ROOM);
        expect(b.x, `${x},${y}`).toBeGreaterThanOrEqual(INSET.left - 1e-6);
        expect(b.x, `${x},${y}`).toBeLessThanOrEqual(SCREEN.w - INSET.right + 1e-6);
        expect(b.y, `${x},${y}`).toBeGreaterThanOrEqual(INSET.top - 1e-6);
        expect(b.y, `${x},${y}`).toBeLessThanOrEqual(SCREEN.h - INSET.bottom + 1e-6);
      }
    }
  });
});

describe('keeping off the buttons in the corner', () => {
  const BUBBLE = 52;
  const AIR = BUBBLE / 2 + 6;
  const BASE = { top: 96, right: 40, bottom: 44, left: 40 };
  /**
   * The buttons as the DOM layer hands them over: the right and lower side, with the air added.
   * The counter of the herd above a row of the Spell Book, the Sticker Book and the camera, with
   * the basket under them as it was, and the row with the newest picture beside the camera.
   */
  const counter: Corner = { right: 385 + AIR, bottom: 70 + AIR };
  const book: Corner = { right: 101 + AIR, bottom: 125 + AIR };
  const basket: Corner = { right: 85 + AIR, bottom: 173 + AIR };
  const lowCounter: Corner = { right: 385 + AIR, bottom: 137 + AIR };
  const chips: Corner = { right: 286 + AIR, bottom: 201 + AIR };
  const chipsWithPicture: Corner = { right: 348 + AIR, bottom: 201 + AIR };
  /** The screens the game is played on, held sideways and upright, and the buttons that are on each. */
  const CASES: readonly { name: string; screen: { w: number; h: number }; parts: readonly Corner[] }[] = [
    { name: '863x360', screen: { w: 863, h: 360 }, parts: [counter, book, basket] },
    { name: '1024x768', screen: { w: 1024, h: 768 }, parts: [counter, book, basket] },
    { name: '390x800', screen: { w: 390, h: 800 }, parts: [counter, book, basket] },
    { name: '667x290', screen: { w: 667, h: 290 }, parts: [counter, book] },
    { name: '844x390', screen: { w: 844, h: 390 }, parts: [counter, chips] },
    { name: '640x360', screen: { w: 640, h: 360 }, parts: [lowCounter, chips] },
    { name: '640x360 with a picture', screen: { w: 640, h: 360 }, parts: [lowCounter, chipsWithPicture] },
    { name: '568x320', screen: { w: 568, h: 320 }, parts: [lowCounter, chips] },
    { name: '568x320 with a picture', screen: { w: 568, h: 320 }, parts: [lowCounter, chipsWithPicture] },
  ];
  const roomOf = (screen: { w: number; h: number }, avoid: readonly Corner[]): Room => ({ screen, inset: BASE, avoid });
  const toward = (degrees: number, far: number) => ({
    x: 1000 + far * Math.cos((degrees * Math.PI) / 180),
    y: 1000 + far * Math.sin((degrees * Math.PI) / 180),
  });
  const mapTo =
    (screen: { w: number; h: number }) =>
    (p: { x: number; y: number }): { x: number; y: number } => ({
      x: p.x - 1000 + screen.w / 2,
      y: p.y - 1000 + screen.h / 2,
    });
  const hit = (b: { x: number; y: number }, part: Corner): boolean =>
    b.x < part.right - 1e-6 && b.y < part.bottom - 1e-6;
  /** Whether a point is on the loop of the walls the bubbles keep to. */
  const onWalls = (b: { x: number; y: number }, screen: { w: number; h: number }): boolean => {
    const near = (a: number, c: number): boolean => Math.abs(a - c) < 1e-6;
    const inX = b.x >= BASE.left - 1e-6 && b.x <= screen.w - BASE.right + 1e-6;
    const inY = b.y >= BASE.top - 1e-6 && b.y <= screen.h - BASE.bottom + 1e-6;
    return (
      (inX && (near(b.y, BASE.top) || near(b.y, screen.h - BASE.bottom))) ||
      (inY && (near(b.x, BASE.left) || near(b.x, screen.w - BASE.right)))
    );
  };

  it('leaves a bubble where it falls on the line toward its exit when no button covers that place', () => {
    const screen = { w: 1024, h: 768 };
    for (const degrees of [0, 20, 90, 135, 200, 270, 315]) {
      const at = toward(degrees, 4000);
      const [plain] = exitArrows([spot('s', at.x, at.y)], mapTo(screen), roomOf(screen, []));
      const [kept] = exitArrows([spot('s', at.x, at.y)], mapTo(screen), roomOf(screen, [counter, book, basket]));
      if ([counter, book, basket].some((part) => hit(plain!, part))) continue;
      expect(kept, `${degrees} degrees`).toEqual(plain);
    }
  });

  it('moves a bubble that a button covers along the wall to the nearest place that none does, under the button or beside it', () => {
    const screen = { w: 640, h: 360 };
    const room = roomOf(screen, [lowCounter, chips]);
    // Straight to the west would be on the buttons. The wall is free below them.
    const west = toward(180, 4000);
    const [w] = exitArrows([spot('w', west.x, west.y)], mapTo(screen), room);
    expect(w!.x).toBeCloseTo(BASE.left);
    expect(w!.y).toBeGreaterThanOrEqual(chips.bottom);
    expect(Math.abs(w!.angle), 'it still points west').toBeGreaterThan(Math.PI * 0.85);
    // Straight to the north would be on the counter. The top wall is free to the right of it.
    const north = toward(270, 4000);
    const [n] = exitArrows([spot('n', north.x, north.y)], mapTo(screen), room);
    expect(n!.y).toBeCloseTo(BASE.top);
    expect(n!.x).toBeGreaterThanOrEqual(lowCounter.right);
    expect(n!.angle, 'it still points north').toBeLessThan(-Math.PI * 0.35);
    expect(n!.angle).toBeGreaterThan(-Math.PI * 0.65);
  });

  for (const { name, screen, parts } of CASES) {
    it(`puts a bubble on no button and on the walls, whichever way the exit lies, on ${name}`, () => {
      const room = roomOf(screen, parts);
      for (let degrees = 0; degrees < 360; degrees += 1) {
        const at = toward(degrees, 4000);
        const [b] = exitArrows([spot('s', at.x, at.y)], mapTo(screen), room);
        const where = `${degrees} degrees at ${b!.x},${b!.y}`;
        for (const part of parts) expect(hit(b!, part), where).toBe(false);
        expect(onWalls(b!, screen), where).toBe(true);
      }
    });

    it(`moves a bubble round the screen without a jump but the one where a button's place gives way to the next, on ${name}`, () => {
      const room = roomOf(screen, parts);
      let jumps = 0;
      let last: { x: number; y: number } | null = null;
      for (let degrees = 0; degrees < 360; degrees += 0.5) {
        const at = toward(degrees, 4000);
        const [b] = exitArrows([spot('s', at.x, at.y)], mapTo(screen), room);
        if (last && Math.hypot(b!.x - last.x, b!.y - last.y) > 60) jumps += 1;
        last = b!;
      }
      expect(jumps).toBeLessThanOrEqual(1);
    });

    it(`shows the nearest three of five ways out, each on no button, on the walls, and clear of the others, from anywhere, on ${name}`, () => {
      const room = roomOf(screen, parts);
      for (let turn = 0; turn < 360; turn += 3) {
        const spots = [0, 72, 144, 216, 288].map((offset, i) => {
          const at = toward(turn + offset + i * 7, 2500 + i * 700);
          return spot(`s${i}`, at.x, at.y);
        });
        const shown = exitArrows(spots, mapTo(screen), room);
        const where = `turn ${turn}`;
        expect(shown, where).toHaveLength(3);
        for (const [i, a] of shown.entries()) {
          for (const part of parts) expect(hit(a, part), `${where}, ${a.portalId}`).toBe(false);
          expect(onWalls(a, screen), `${where}, ${a.portalId}`).toBe(true);
          for (const b of shown.slice(i + 1))
            expect(
              Math.hypot(a.x - b.x, a.y - b.y),
              `${where}, ${a.portalId} and ${b.portalId}`,
            ).toBeGreaterThanOrEqual(APART - 1e-6);
        }
        const nearest = [...spots]
          .map((s) => ({
            id: s.portalId,
            far: Math.hypot(mapTo(screen)(s.at).x - screen.w / 2, mapTo(screen)(s.at).y - screen.h / 2),
          }))
          .sort((a, b) => a.far - b.far)
          .slice(0, 3)
          .map((s) => s.id)
          .sort();
        expect(shown.map((a) => a.portalId).sort(), `${where}: the nearest three`).toEqual(nearest);
      }
    });

    it(`keeps the bubble that hovers over a thing off the buttons and inside the walls, wherever the thing is, on ${name}`, () => {
      const room = roomOf(screen, parts);
      for (let x = 0; x <= screen.w; x += 17) {
        for (let y = 0; y <= screen.h; y += 13) {
          const b = seekBubble({ x: 1000 - screen.w / 2 + x, y: 1000 - screen.h / 2 + y }, mapTo(screen), room);
          const where = `${x},${y} at ${b.x},${b.y}`;
          for (const part of parts) expect(hit(b, part), where).toBe(false);
          expect(b.x, where).toBeGreaterThanOrEqual(BASE.left - 1e-6);
          expect(b.x, where).toBeLessThanOrEqual(screen.w - BASE.right + 1e-6);
          expect(b.y, where).toBeGreaterThanOrEqual(BASE.top - 1e-6);
          expect(b.y, where).toBeLessThanOrEqual(screen.h - BASE.bottom + 1e-6);
        }
      }
    });
  }

  it('is not troubled by a button that ends above the first row of bubbles, such as the look-around badge', () => {
    const screen = { w: 863, h: 360 };
    const at = toward(250, 4000);
    const [plain] = exitArrows([spot('s', at.x, at.y)], mapTo(screen), roomOf(screen, []));
    const [badge] = exitArrows([spot('s', at.x, at.y)], mapTo(screen), roomOf(screen, [{ right: 200, bottom: 60 }]));
    expect(badge).toEqual(plain);
  });

  it('gives the room back when the basket has faded away, since it is no longer one of the buttons', () => {
    const screen = { w: 1024, h: 768 };
    const at = toward(206, 4000);
    const [shown] = exitArrows([spot('s', at.x, at.y)], mapTo(screen), roomOf(screen, [counter, book, basket]));
    const [resting] = exitArrows([spot('s', at.x, at.y)], mapTo(screen), roomOf(screen, [counter, book]));
    expect(resting!.y).toBeLessThan(shown!.y);
  });

  it('does not mind the order the buttons come in', () => {
    const screen = { w: 640, h: 360 };
    const at = toward(235, 4000);
    const [once] = exitArrows([spot('s', at.x, at.y)], mapTo(screen), roomOf(screen, [lowCounter, chips, basket]));
    for (const order of [
      [basket, lowCounter, chips],
      [chips, basket, lowCounter],
    ])
      expect(exitArrows([spot('s', at.x, at.y)], mapTo(screen), roomOf(screen, order))[0]).toEqual(once);
  });

  it('leaves the bubble where it was when buttons cover every wall, which a screen too small for its buttons comes to', () => {
    const screen = { w: 300, h: 200 };
    const everything: Corner = { right: 400, bottom: 400 };
    const at = toward(30, 4000);
    const [plain] = exitArrows([spot('s', at.x, at.y)], mapTo(screen), roomOf(screen, []));
    const [b] = exitArrows([spot('s', at.x, at.y)], mapTo(screen), roomOf(screen, [everything]));
    expect(b!.x).toBeCloseTo(plain!.x);
    expect(b!.y).toBeCloseTo(plain!.y);
  });
});
