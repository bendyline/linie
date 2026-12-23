import { describe, expect, it } from 'vitest';
import { cpuMsOf } from '../../test-cpu.ts';
import { fitsPattern, matchPattern, matchText, patternError } from './grep.ts';

const FILES = [
  {
    path: 'src/a.js',
    lines: ['const run = require("child_process").exec;', 'run(req.query.cmd);'],
  },
  { path: 'src/b.py', lines: ['import os', 'os.system(command)', 'RUN = 1'] },
];

describe('finding text', () => {
  it('ignores case unless told not to, and counts past what it returns', () => {
    expect(matchText(FILES, 'run', false, 10)).toEqual({
      found: [
        [0, 1],
        [0, 2],
        [1, 3],
      ],
      total: 3,
    });
    expect(matchText(FILES, 'RUN', true, 10).found).toEqual([[1, 3]]);
    expect(matchText(FILES, 'run', false, 1)).toEqual({ found: [[0, 1]], total: 3 });
  });

  it('reads a pattern as a regular expression only when asked to', async () => {
    expect(matchText(FILES, 'os.system(', false, 10).total).toBe(1);
    expect(await matchPattern(FILES, 'os\\.system\\(\\w+\\)', false, 10)).toEqual({
      found: [[1, 2]],
      total: 1,
    });
    expect(patternError('os.system(')).toMatch(/Unterminated group|Invalid/i);
    expect(patternError('a+b')).toBeNull();
  });

  it('gives up on a pattern that would take forever, without hanging', async () => {
    const trap = [{ path: 'x.js', lines: [`${'a'.repeat(40)}!`] }];
    const started = performance.now();
    expect(await matchPattern(trap, '(a+)+$', false, 10)).toBe('too slow');
    // It is stopped after two seconds, and later on a busy computer. Left alone, it takes hours.
    expect(performance.now() - started).toBeLessThan(30_000);
  });
});

describe('a path pattern', () => {
  it.each([
    ['*.py', 'src/b.py', true],
    ['*.py', 'src/b.pyc', false],
    ['src/*auth*', 'src/api/authorize.js', true],
    ['src/*auth*', 'lib/auth.js', false],
    ['README*', 'docs/readme.md', true],
    ['?.js', 'src/a.js', true],
    ['./src/*', 'src/a.js', true],
  ])('%s fits %s: %s', (pattern, path, fits) => {
    expect(fitsPattern(pattern, path)).toBe(fits);
  });

  it('stays quick on a path written to make it slow', () => {
    const spent = cpuMsOf(() => {
      expect(fitsPattern(`${'*a'.repeat(30)}b`, `${'a'.repeat(5_000)}`)).toBe(false);
    });
    expect(spent).toBeLessThan(1_000);
  });
});
