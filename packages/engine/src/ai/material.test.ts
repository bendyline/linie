import { describe, expect, it } from 'vitest';
import { showAround } from './material.ts';

const lines = (count: number, name: string) =>
  Array.from({ length: count }, (_, index) => `${name} ${index + 1}`).join('\n');
const FILES: Record<string, string> = {
  'a.js': lines(400, 'a'),
  'b.js': lines(3, 'b'),
};
const read = (path: string) => FILES[path] ?? null;

describe('the code around a claim', () => {
  it('shows the lines it is about, and what fits around them', () => {
    const { blocks, lines: shown, byFile } = showAround(read, [{ path: 'a.js', line: 200 }], 600);
    expect(blocks).toHaveLength(1);
    const introduction = blocks[0]?.introduction ?? '';
    const [, from = 0, to = 0] =
      /lines (\d+) to (\d+) of 400/.exec(introduction)?.map(Number) ?? [];
    expect(from).toBeLessThan(200);
    expect(to).toBeGreaterThan(200);
    expect(blocks[0]?.text).toContain('200: a 200');
    expect(shown).toContain('a 200');
    expect(blocks[0]?.text.length).toBeLessThanOrEqual(600);
    // At its own place, so that a quotation is found where it is in the file.
    expect(byFile.get('a.js')?.[199]).toBe('a 200');
    expect(
      byFile
        .get('a.js')
        ?.slice(0, from - 1)
        .join(''),
    ).toBe('');
  });

  it('shows two places in one file together when they fit, and the first when not', () => {
    const near = showAround(
      read,
      [
        { path: 'a.js', line: 10 },
        { path: 'a.js', line: 14 },
      ],
      600,
    );
    expect(near.blocks[0]?.text).toContain('10: a 10');
    expect(near.blocks[0]?.text).toContain('14: a 14');
    const far = showAround(
      read,
      [
        { path: 'a.js', line: 10 },
        { path: 'a.js', line: 390 },
      ],
      600,
    );
    expect(far.blocks[0]?.text).toContain('10: a 10');
    expect(far.blocks[0]?.text).not.toContain('390: a 390');
  });

  it('shares the room between files, shows a short one whole, and skips one it cannot read', () => {
    const { blocks } = showAround(
      read,
      [
        { path: 'a.js', line: 50 },
        { path: 'b.js', line: 99 },
        { path: 'gone.js', line: 1 },
      ],
      1_000,
    );
    expect(blocks.map(({ introduction }) => introduction)).toEqual([
      expect.stringMatching(/^This is part of the file "a\.js", lines \d+ to \d+ of 400\.$/),
      'This is the file "b.js".',
    ]);
    expect(blocks[0]?.text.length).toBeLessThanOrEqual(500);
  });
});
