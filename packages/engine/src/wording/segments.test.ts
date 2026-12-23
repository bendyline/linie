import { describe, expect, it } from 'vitest';
import { cpuMsOf } from '../test-cpu.ts';
import { type Family, familyOf, partFinder, readParts } from './segments.ts';

/** Every part with its text, except the code between them. */
function parts(text: string, family: Family): string[] {
  const runs = readParts(text, family);
  expect(runs.map(({ start, end }) => text.slice(start, end)).join('')).toBe(text);
  return runs
    .filter(({ part }) => part !== 'name')
    .map(({ part, start, end }) => `${part} ${text.slice(start, end).trim()}`);
}

describe('readParts', () => {
  it('reads code with C-like comments', () => {
    expect(parts("let a = 'key'; // why\n/* and\nhow */ say(`Not now, ${b}`);", 'c')).toEqual([
      "string 'key'",
      'comment // why',
      'comment /* and\nhow */',
      'message `Not now, ${b}`',
    ]);
  });

  it('is not misled by comment marks in strings, or by escaped quotes', () => {
    expect(parts(String.raw`go("https://x.y", "say \"hi there\" // b");`, 'c')).toEqual([
      'string "https://x.y"',
      String.raw`message "say \"hi there\" // b"`,
    ]);
  });

  it('ends a quote with its line, so that one apostrophe does not hide the rest', () => {
    expect(parts("it's\nx // note", 'c')).toEqual(["string 's", 'comment // note']);
  });

  it('reads the text that a component shows', () => {
    expect(
      parts(
        'return <p title="Close it">Hi there {name}, bye</p>; if (a > b) { } // x',
        'component',
      ),
    ).toEqual(['message "Close it"', 'text Hi there', 'text , bye', 'comment // x']);
  });

  it('reads scripts, settings and Python', () => {
    expect(parts('"""What it does."""\na = "#fff"  # color\n', 'hash')).toEqual([
      'comment """What it does."""',
      'string "#fff"',
      'comment # color',
    ]);
  });

  it('reads pages, with the code inside them', () => {
    const page = '<h1>Hi</h1><!-- no --><script>let a; // b\n</script><p>Bye</p>';
    expect(parts(page, 'markup')).toEqual([
      'text Hi',
      'comment <!-- no -->',
      'comment // b',
      'text Bye',
    ]);
  });

  it('reads JSON, where a sentence is a message', () => {
    expect(parts('{"title": "Try it again"}', 'json')).toEqual([
      'string "title"',
      'message "Try it again"',
    ]);
  });

  it('stays fast on text built to stall it', () => {
    const built: [Family, string][] = [
      ['c', '"'],
      ['c', '/*'],
      ['c', '`\\'],
      ['c', '"a'],
      ['component', '> a'],
      ['component', '>a '],
      ['hash', '"""'],
      ['markup', '<!--'],
      ['markup', '<script>'],
    ];
    const spent = cpuMsOf(() => {
      for (const [family, piece] of built) readParts(piece.repeat(200_000), family);
      readParts(`"${'a'.repeat(1_000_000)}"`, 'c');
      readParts(`>${'a'.repeat(1_000_000)}`, 'component');
    });
    expect(spent).toBeLessThan(5_000);
  });
});

it('finds the part at an offset, in any order', () => {
  const at = partFinder(readParts('a // b\nc', 'c'));
  expect([at(0), at(3), at(7), at(2)]).toEqual(['name', 'comment', 'name', 'comment']);
});

it('tells families apart by name', () => {
  const families = [
    'a.ts',
    'a.tsx',
    'Dockerfile',
    '.env.local',
    'a.sql',
    'a.csv',
    'LICENSE',
    'a.md',
  ];
  expect(families.map(familyOf)).toEqual([
    'c',
    'component',
    'hash',
    'hash',
    'dash',
    'data',
    'prose',
    'prose',
  ]);
});
