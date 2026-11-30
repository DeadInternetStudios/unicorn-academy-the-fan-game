import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../src/domain/config';
import type { Decor } from '../../src/shared/compiled-map';
import { LogicMap } from '../../src/shared/map';
import { stonePictureProblems, stoneProblems } from '../../tools/maps/compile';
import { CREEK_STONES, creek, meadow } from '../domain/fixtures';

/** `creek` with a stone more, and what joins it to the rest, as `more` has it. */
function withStone(
  stone: { x: number; y: number; rx: number; ry: number },
  more: (links: [number, number][]) => [number, number][] = (links) => links,
): LogicMap {
  const map = creek([...CREEK_STONES, stone]);
  const field = map.stones!;
  return LogicMap.parse({ ...map, stones: { ...field, links: more(field.links.map(([a, b]) => [a, b])) } });
}

describe('the stones of a river, checked when the map is built', () => {
  it('has nothing to say about a map that has none', () => {
    expect(stoneProblems(meadow())).toEqual([]);
  });

  it('finds nothing wrong with a creek that can be hopped across', () => {
    expect(stoneProblems(creek())).toEqual([]);
  });

  it('names a stone that has no hop leading on from it', () => {
    const problems = stoneProblems(withStone({ x: 968, y: 300, rx: 48, ry: 52 }));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('stone 4');
    expect(problems[0]).toContain('no hop');
  });

  it('names a stone that touches the land, so it is no island', () => {
    const problems = stoneProblems(withStone({ x: 860, y: 300, rx: 48, ry: 52 }, (links) => [...links, [4, 0]]));
    expect(problems.some((p) => p.includes('stone 4') && p.includes('touches land'))).toBe(true);
  });

  it('names two stones that are one piece of ground', () => {
    const problems = stoneProblems(withStone({ x: 1010, y: 768, rx: 48, ry: 52 }, (links) => [...links, [4, 1]]));
    expect(problems.some((p) => p.includes('one piece of ground with stone 0'))).toBe(true);
  });

  it('names a hop that is longer than a hop reaches', () => {
    const problems = stoneProblems(withStone({ x: 968, y: 100, rx: 48, ry: 52 }, (links) => [...links, [0, 4]]));
    expect(problems.some((p) => p.includes(`over the ${CONFIG.hop.reach} a hop reaches`))).toBe(true);
  });
});

describe('the picture of a stone, checked when the map is built', () => {
  const picture = (layer: Decor['layer'], x = 968, y = 768): Decor => ({ layer, sprite: 'sh-stone-1', x, y });

  it('has nothing to say about a stone that lies flat on the ground, or about a map without stones', () => {
    expect(stonePictureProblems(creek(), [picture('ground-detail')])).toEqual([]);
    expect(stonePictureProblems(meadow(), [picture('object-bases')])).toEqual([]);
  });

  it('names a stone whose picture is on the layer of what stands, where a hop is drawn behind it', () => {
    const problems = stonePictureProblems(creek(), [picture('object-bases')]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('stone 0');
    expect(problems[0]).toContain('ground-detail');
    expect(stonePictureProblems(creek(), [picture('foreground', 1108, 1000)])[0]).toContain('stone 3');
  });

  it('lets a tree stand by a stone, off its ground', () => {
    expect(stonePictureProblems(creek(), [{ layer: 'object-bases', sprite: 'tree', x: 968, y: 700 }])).toEqual([]);
  });
});
