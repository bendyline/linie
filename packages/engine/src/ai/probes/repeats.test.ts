import type { FileFinding } from '@bendyline/linie';
import { describe, expect, it } from 'vitest';
import type { ProbeId } from './catalog.ts';
import { functionStarts, mergeRepeats } from './repeats.ts';

/** Which lines belong together, as groups of line numbers. */
function groups(text: string): number[][] {
  const lines = text.split('\n');
  const starts = functionStarts(lines);
  const numbers = lines.flatMap((line, index) => (line.trim() === '' ? [] : [index]));
  return [...Map.groupBy(numbers, (index) => starts[index]).values()].map((group) =>
    group.map((index) => index + 1),
  );
}

describe('the function that a line is in', () => {
  it.each([
    [
      'functions',
      'function a(x) {\n  one(x);\n\n  two(x);\n}\nfunction b() {\n  c();\n}',
      [
        [1, 2, 4, 5],
        [6, 7, 8],
      ],
    ],
    [
      'arguments on lines of their own',
      'def a(\n    x,\n):\n    one(x)\ndef b():\n    two()',
      [
        [1, 2, 3, 4],
        [5, 6],
      ],
    ],
    [
      'decorators',
      '@app.post("/a")\n@signed\ndef a():\n    one()\n@app.post("/b")\ndef b():\n    two()',
      [
        [1, 2, 3, 4],
        [5, 6, 7],
      ],
    ],
    [
      'methods of a class',
      'export class A {\n  a() {\n    one();\n  }\n  b() {\n    two();\n  }\n}',
      [
        [1, 8],
        [2, 3, 4],
        [5, 6, 7],
      ],
    ],
    [
      'functions in an object',
      'module.exports = {\n  a() {\n    one();\n  },\n  b() {\n    two();\n  },\n};',
      [
        [1, 8],
        [2, 3, 4],
        [5, 6, 7],
      ],
    ],
    [
      'handlers',
      "app.get('/a', (q) => {\n  one(q);\n});\napp.get('/b', (q) => {\n  two(q);\n});",
      [
        [1, 2, 3],
        [4, 5, 6],
      ],
    ],
    [
      'a brace on its own line',
      'void a()\n{\n    one();\n}\nvoid b()\n{\n    two();\n}',
      [
        [1, 2, 3, 4],
        [5, 6, 7, 8],
      ],
    ],
    [
      'branches',
      'def a():\n    if x:\n        one()\n    else:\n        two()\n    three()',
      [[1, 2, 3, 4, 5, 6]],
    ],
    [
      'a comment that is not indented',
      'function a() {\n  one();\n// old();\n  two();\n}',
      [[1, 2, 3, 4, 5]],
    ],
  ])('is right for %s', (_name, text, expected) => {
    expect(groups(text)).toEqual(expected);
  });

  it('takes any text, and does not take long', () => {
    const odd = ['', '}', ')))', '\t\t}', '  @a', '@', 'else', '   x', '{'];
    expect(functionStarts(odd)).toHaveLength(odd.length);
    expect(functionStarts([])).toEqual([]);
    const deep = Array.from({ length: 20_000 }, (_, at) => `${' '.repeat(at % 2_000)}x {`);
    expect(functionStarts(deep)).toHaveLength(deep.length);
  });
});

describe('repeats', () => {
  const LINES =
    'function a(x) {\n  one(x);\n  two(x);\n  three(x);\n}\nfunction b(x) {\n  one(x);\n}'.split(
      '\n',
    );
  const finding = (
    line: number,
    rule = 'path-traversal',
    more: Partial<FileFinding> = {},
  ): FileFinding => ({
    ...{ rule: `ai/${rule}`, severity: 'medium', confidence: 'medium', title: `About ${line}` },
    ...{ detail: 'It is bad.', cwe: null, line, evidence: LINES[line - 1] as string },
    around: `around ${line}`,
    ...more,
  });
  /** `true` for what the model raised by itself. */
  const merge = (...claims: [FileFinding, ProbeId | true][]) =>
    mergeRepeats(
      claims.map(([claim]) => claim),
      new Map(claims.flatMap(([claim, by]) => (by === true ? [] : [[claim, by] as const]))),
      LINES,
    );

  it('become one finding that names every line', () => {
    const [only, ...others] = merge(
      [finding(3), true],
      [finding(4, undefined, { severity: 'high' }), 'file-paths'],
      [finding(2), 'archive-entries'],
    );
    expect(others).toEqual([]);
    expect(only).toMatchObject({ line: 3, title: 'About 3', severity: 'high', alsoAt: [2, 4] });
    expect(only?.detail).toBe('It is bad. The same weakness is at lines 2, 4.');
  });

  it('stay apart in another function, or about another weakness', () => {
    const claims: [FileFinding, ProbeId | true][] = [
      [finding(2), true],
      [finding(7), 'file-paths'],
      [finding(3, 'sql-injection'), 'database-queries'],
    ];
    expect(merge(...claims)).toEqual(claims.map(([claim]) => claim));
  });

  it('stay apart under a name for many weaknesses, unless one probe found them', () => {
    const broad = 'denial-of-service';
    expect(merge([finding(2, broad), true], [finding(3, broad), 'crash'])).toHaveLength(2);
    expect(merge([finding(2, broad), 'decompression'], [finding(3, broad), 'crash'])).toHaveLength(
      2,
    );
    expect(merge([finding(2, broad), 'crash'], [finding(3, broad), 'crash'])).toHaveLength(1);
  });

  it('stay apart for slow patterns, as each has to be rewritten', () => {
    const slow = (line: number) => finding(line, 'denial-of-service');
    expect(merge([slow(2), 'slow-patterns'], [slow(3), 'slow-patterns'])).toHaveLength(2);
  });

  it('leaves alone what the model raised by itself', () => {
    const own = [finding(2), finding(3)];
    expect(merge(...own.map((claim) => [claim, true] as [FileFinding, true]))).toEqual(own);
    // A third place joins the nearer one.
    expect(merge([finding(1), true], [finding(3), true], [finding(4), 'file-paths'])).toMatchObject(
      [{ line: 1 }, { line: 3, alsoAt: [4] }],
    );
  });

  it('makes another finding of it when a line is added, so that a decision does not hide that line', () => {
    const one = merge([finding(2), 'file-paths'], [finding(3), 'file-paths']);
    const more = merge(
      [finding(2), 'file-paths'],
      [finding(3), 'file-paths'],
      [finding(4), 'file-paths'],
    );
    expect(one[0]?.around).toBe(
      merge([finding(2), 'file-paths'], [finding(3), 'file-paths'])[0]?.around,
    );
    expect(new Set([finding(2).around, one[0]?.around, more[0]?.around]).size).toBe(3);
  });
});
