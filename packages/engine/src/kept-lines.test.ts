import { describe, expect, it } from 'vitest';
import { keptLines } from './kept-lines.ts';

const kept = (before: string, after: string) =>
  [...keptLines([...before], [...after])]
    .sort(([a], [b]) => a - b)
    .map(([is, was]) => `${was}>${is}`);

describe('keptLines', () => {
  it('matches what stayed, with its old and its new place', () => {
    expect(kept('abc', 'abc')).toEqual(['1>1', '2>2', '3>3']);
    expect(kept('abc', 'axbc')).toEqual(['1>1', '2>3', '3>4']);
    expect(kept('abcd', 'ad')).toEqual(['1>1', '4>2']);
    expect(kept('abc', 'xyz')).toEqual([]);
    expect(kept('', 'ab')).toEqual([]);
    expect(kept('ab', '')).toEqual([]);
  });

  it('does not take a line for one that reads the same elsewhere', () => {
    // The first `=` went with what was around it, and another came.
    expect(kept('p=q12345', '12345r=s')).toEqual(['4>1', '5>2', '6>3', '7>4', '8>5']);
    expect(kept('p=q12345', 'p=q12345r=s')).not.toContain('2>10');
  });

  it('finds lines that repeat between lines that do not', () => {
    expect(kept('a==b==c', 'xa==yb==cz')).toEqual([
      '1>2',
      '2>3',
      '3>4',
      '4>6',
      '5>7',
      '6>8',
      '7>9',
    ]);
  });

  it('never matches two lines that differ, crosses, or uses one twice', () => {
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % below;
    };
    for (let round = 0; round < 2000; round++) {
      const text = () => Array.from({ length: random(14) }, () => 'abcdef='[random(7)] as string);
      const [before, after] = [text(), text()];
      const pairs = [...keptLines(before, after)].sort(([a], [b]) => a - b);
      let last = 0;
      for (const [is, was] of pairs) {
        expect(after[is - 1]).toBe(before[was - 1]);
        expect(was).toBeGreaterThan(last);
        last = was;
      }
    }
  });

  it('stays quick on files made to be slow', () => {
    const size = 500_000;
    const make = (line: (at: number) => string) =>
      Array.from({ length: size }, (_, at) => line(at));
    const cases = [
      [make(() => ''), ['x', ...make(() => ''), 'y']],
      [make(String), make((at) => String(size - at))],
      [make((at) => String(at % 2)), make((at) => String((at + 1) % 3))],
      // Each split leaves one more line that is unique.
      [
        make((at) => String(Math.min(at, size - at))),
        make((at) => String(Math.min(at, size - at) + 1)),
      ],
    ] as const;
    for (const [before, after] of cases) {
      const start = performance.now();
      keptLines(before, after);
      expect(performance.now() - start).toBeLessThan(5000);
    }
  });
});
