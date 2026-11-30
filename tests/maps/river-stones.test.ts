import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../src/domain/config';
import { unicornList } from '../../src/domain/ops';
import type { World } from '../../src/domain/types';
import { dispatch } from '../../src/domain/world';
import { decorDepth, standingDepth } from '../../src/render/depth';
import { CompiledMap } from '../../src/shared/compiled-map';
import { Manifest } from '../../src/shared/manifest';
import { ALL, makeWorld, run } from '../domain/fixtures';

const manifest = Manifest.parse(JSON.parse(readFileSync('public/assets/manifest.json', 'utf8')));
const river = CompiledMap.parse(JSON.parse(readFileSync(`public/assets/${manifest.maps.river!.file}`, 'utf8')));
const spots = river.logic.stones!.spots;

/** The picture of stone `i`: the decor that stands at its middle. */
const pictureOf = (i: number) => {
  const s = spots[i]!;
  const found = river.render.decor.filter(
    (d) => d.sprite.startsWith('sh-stone-') && Math.abs(d.x - s.x) < 2 && Math.abs(d.y - s.y) < 2,
  );
  expect(found, `stone ${i}`).toHaveLength(1);
  return found[0]!;
};

interface Frames {
  /** Looks at one stone and one unicorn: she was on it, in the air to it, or in the air from it. */
  looked: number;
  hopping: number;
  /** Where she was drawn behind the picture, or on the same depth as it, which is a toss-up. */
  hidden: string[];
}

/**
 * Takes the whole herd across the river by its stones from `spawn` to `to`, and every step reads, for
 * each unicorn who is on a stone, leaping to one or has just left one, which of the two the screen
 * draws on top. The picture of a stone is drawn by its depth, and a unicorn by the y of her feet.
 */
function cross(spawnId: string, to: { x: number; y: number }, seed: number): Frames {
  const world: World = makeWorld({
    map: river.logic,
    recruited: ALL.filter((id) => id !== 'wildstar'),
    seed,
    arrival: { kind: 'spawn', spawnId },
  });
  dispatch(world, { type: 'move', commandId: 'cross', destination: to });
  const frames: Frames = { looked: 0, hopping: 0, hidden: [] };
  for (let t = 0; t < 120 && !(world.leader.phase === 'idle' && world.time > 1); t += CONFIG.step) {
    run(world, CONFIG.step);
    for (const u of unicornList(world)) {
      const stones = u.hop ? [u.hop.stone, world.nav.stoneAt(u.hop.from)] : [world.nav.stoneAt(u.pos)];
      if (u.hop) frames.hopping++;
      for (const s of stones) {
        if (s < 0) continue;
        frames.looked++;
        const her = standingDepth(u.pos.y);
        const its = decorDepth(pictureOf(s));
        if (her <= its)
          frames.hidden.push(`${u.id} ${u.hop ? 'in the air' : 'standing'} at y ${Math.round(u.pos.y)}, stone ${s}`);
      }
    }
  }
  return frames;
}

describe('the herd crossing the river by its stones', () => {
  it('has a picture for each of the 34 stones', () => {
    expect(spots).toHaveLength(34);
    for (let i = 0; i < spots.length; i++) pictureOf(i);
  });

  for (const [name, spawnId, to] of [
    ['north from the garden bank', 'from-garden', { x: 2560, y: 1092 }],
    ['south from the hall', 'from-magic-hall', { x: 170, y: 2816 }],
  ] as const) {
    it(`never draws a unicorn behind the stone she stands on or hops to or from, going ${name}`, () => {
      for (const seed of [1, 2]) {
        const frames = cross(spawnId, to, seed);
        // It crossed by hopping: this is not a walk along a bank that never touched a stone.
        expect(frames.hopping, `seed ${seed}`).toBeGreaterThan(100);
        expect(frames.looked, `seed ${seed}`).toBeGreaterThan(200);
        expect(frames.hidden.slice(0, 5), `seed ${seed}: ${frames.hidden.length} of ${frames.looked}`).toEqual([]);
      }
    });
  }
});
