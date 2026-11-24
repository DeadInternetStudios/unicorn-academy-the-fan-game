import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../src/domain/config';
import { LogicMap } from '../../src/shared/map';
import { stoneProblems } from '../../tools/maps/compile';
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
