import { describe, expect, it } from 'vitest';
import { wallBlocks, wallFor } from './wall.tsx';

/** Counts the blocks of each kind, in the order in which they appear. */
function wall(done: number, total: number, failed = 0, count = 48): string {
  const blocks = wallBlocks({ done, failed, total }, count);
  return [...new Set(blocks)]
    .map((kind) => `${blocks.filter((block) => block === kind).length} ${kind}`)
    .join(', ');
}

describe('wallBlocks', () => {
  it('gives every kind its share', () => {
    expect(wall(20, 20)).toBe('48 laid');
    expect(wall(15, 20)).toBe('36 laid, 12 gap');
    expect(wall(2, 4, 1, 16)).toBe('8 laid, 4 gap, 4 failed');
    expect(wall(0, 3)).toBe('48 gap');
  });

  it('is never whole while something is missing', () => {
    expect(wall(89_999, 90_000)).toBe('47 laid, 1 gap');
    expect(wall(89_999, 90_000, 1)).toBe('47 laid, 1 failed');
    expect(wall(89_998, 90_000, 1)).toBe('46 laid, 1 gap, 1 failed');
    expect(wall(0, 90_000, 89_999)).toBe('1 gap, 47 failed');
  });
});

describe('wallFor', () => {
  const coverage = { files: 100, analyzed: 30, binary: 60, tooLarge: 5, failed: 1, pending: 4 };
  const reading = { stage: 'reading', done: 7, total: null } as const;

  it('shows the work that goes on', () => {
    expect(wallFor({ stage: 'reviewing', done: 3, total: 9 }, coverage)).toEqual({
      done: 3,
      failed: 0,
      total: 9,
      state: 'running',
    });
  });

  it('leaves the last wall up while files are counted', () => {
    const last = { done: 90, failed: 1, total: 100 };
    expect(wallFor(reading, coverage)).toEqual({ ...last, state: 'counting' });
    expect(wallFor(reading, null)).toMatchObject({ done: 0, state: 'counting' });
    expect(wallFor(null, coverage)).toEqual({ ...last, state: 'finished' });
  });

  it('is not there when there is nothing to show', () => {
    expect(wallFor(null, null)).toBeNull();
    expect(wallFor(null, { ...coverage, files: 0 })).toBeNull();
  });
});
