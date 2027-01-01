import { describe, expect, it } from 'vitest';
import { cpuMsOf } from '../../test-cpu.ts';
import { slowPatterns } from './slow-patterns.ts';

const growthIn = (text: string, path = 'a.ts') => [...slowPatterns(path, text.split('\n'))];
/** The pattern as text, so that this file holds no slow ones that run. */
const growth = (pattern: string, flags = '') => growthIn(`x = /${pattern}/${flags};`)[0]?.[1];

describe('how fast the time of a regular expression grows', () => {
  it.each([
    ['spaces at the end', '\\s+$'],
    ['anything up to a mark that may be missing', '<!--.*?-->', 's'],
    ['two loops that share characters', '^\\w*\\d*$'],
    ['a tag that is never closed', '<a[^>]*>'],
    ['a link in Markdown', '\\[([^\\]]*)\\]\\(([^)]*)\\)'],
  ])('is a square for %s', (_name, pattern, flags = '') => {
    expect(growth(pattern, flags)).toBe('quadratic');
  });

  it('is a cube for three such loops, and more than any power for a loop in a loop', () => {
    expect(growth('^\\w*\\d*[a-z0-9]*$')).toBe('cubic');
    expect(growth('^(a+)+$')).toBe('exponential');
  });

  it.each([
    ['one loop from the start', '^\\s+'],
    ['a loop up to the first other character', '^[^,]*,'],
    ['loops that share nothing', '^\\d+[a-z]+$'],
    ['a loop with a limit', '\\s{0,20}$'],
    ['words', 'abc|def'],
    ['a loop that nothing follows', '\\d+', 'g'],
  ])('is no more than the text for %s', (_name, pattern, flags = '') => {
    expect(growth(pattern, flags)).toBeUndefined();
  });

  it('is found on its line, in Python and in parts of a page too', () => {
    expect(growthIn('const a = 1;\nconst b = t.replace(/\\s+$/, "");')).toEqual([[2, 'quadratic']]);
    expect(growthIn("import re\nx = re.sub(r'\\s+$', '', t)", 'a.py')).toEqual([[2, 'quadratic']]);
    expect(growthIn("x = re.match(r'^(?P<n>a+)+$', t)", 'a.py')).toEqual([[1, 'exponential']]);
    expect(growthIn('<script>\nt.replace(/\\s+$/, "");\n</script>', 'a.vue')).toHaveLength(1);
    expect(growthIn('x = /\\s+$/;', 'notes.txt')).toEqual([]);
  });

  it('is worked out in little time, also for patterns made to be slow', () => {
    const hostile = [
      '(a|b|ab)*'.repeat(200),
      `${'('.repeat(700)}a${')*'.repeat(700)}`,
      '\\w*'.repeat(600),
      '(a?){1000}'.repeat(150),
      '[^a]*[^b]*'.repeat(190),
    ];
    for (const pattern of hostile) {
      const text = Array.from({ length: 40 }, () => `x = /${pattern}/;`).join('\n');
      expect(
        cpuMsOf(() => growthIn(text)),
        pattern.slice(0, 20),
      ).toBeLessThan(8000);
    }
  }, 60_000);
});
