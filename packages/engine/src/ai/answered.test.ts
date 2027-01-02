import { describe, expect, it } from 'vitest';
import { type Settled, hintsIn, showAnswers, similarTo as similarIn } from './answered.ts';

const PATHS = [
  'web/src/limits.ts',
  'web/src/doc/tree.ts',
  'web/src/doc/list.ts',
  'web/src/page/catch.ts',
  'jobs/src/limits.ts',
  'jobs/src/run.ts',
  'app/(shop)/page.tsx',
];
const RULE = 'ai/denial-of-service';
const settled = (path: string, note: string, more: Partial<Settled['finding']> = {}): Settled => ({
  note,
  finding: { path, line: 5, rule: RULE, title: `About ${path}`, ...more },
});
const placesIn = (note: string) => hintsIn([settled('a.ts', note)], PATHS)[0]?.places ?? [];
const similarTo = (about: typeof claim, answers: readonly Settled[]) =>
  similarIn(about, hintsIn(answers, PATHS));
const claim = { path: 'web/src/doc/tree.ts', line: 9, rule: RULE, title: 'Too deep' };

describe('the places that an answer names', () => {
  it.each([
    ['It is refused (web/src/limits.ts:13).', ['web/src/limits.ts', 13]],
    ['See ./web/src/limits.ts:20-23, where it ends', ['web/src/limits.ts', 20]],
    ['catch.ts:1163 catches it', ['web/src/page/catch.ts', 1163]],
    ['`doc/list.ts:7`', ['web/src/doc/list.ts', 7]],
    ['[here](web/src/limits.ts:4)', ['web/src/limits.ts', 4]],
    ['web\\src\\limits.ts:4', ['web/src/limits.ts', 4]],
    ['app/(shop)/page.tsx:3', ['app/(shop)/page.tsx', 3]],
  ])('%s', (note, [path, line]) => {
    expect(placesIn(note)).toEqual([{ path, line }]);
  });

  it.each([
    ['two files have that name', 'limits.ts:13'],
    ['there is no such file', 'web/src/other.ts:13'],
    ['only the end of a name fits', 'its.ts:13'],
    ['there is no line', 'web/src/limits.ts'],
    ['lines count from 1', 'web/src/limits.ts:0'],
    ['the line is no number of a line', 'web/src/limits.ts:123456789'],
  ])('none when %s', (_why, note) => {
    expect(placesIn(note)).toEqual([]);
  });

  it('are found quickly in a note that was made to be slow', () => {
    const started = performance.now();
    for (const part of ['a/', 'a.', '(', 'a:1', '](']) placesIn(part.repeat(100_000));
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

describe('answers about similar claims', () => {
  it('are about the same kind of problem, and name a place', () => {
    const fits = settled('web/src/page/catch.ts', 'It is caught (catch.ts:4).');
    const others = [
      settled('web/src/page/catch.ts', 'Nothing comes from outside.'),
      settled('web/src/page/catch.ts', 'Checked in limits (web/src/limits.ts:4).', {
        rule: 'ai/path-traversal',
      }),
    ];
    expect(similarTo(claim, [...others, fits])).toEqual({
      answers: [fits],
      places: [{ path: 'web/src/page/catch.ts', line: 4 }],
    });
    expect(similarTo(claim, others)).toEqual({ answers: [], places: [] });
  });

  it('are never about the claim itself', () => {
    const note = 'It is refused (web/src/limits.ts:13).';
    const own = [
      settled(claim.path, note, { line: claim.line }),
      settled(claim.path, note, { title: claim.title }),
    ];
    expect(similarTo(claim, own).places).toEqual([]);
    expect(similarTo(claim, [settled(claim.path, note)]).places).toHaveLength(1);
  });

  it('show first what several answers name, and then what was said about a file nearby', () => {
    const answers = [
      settled('jobs/src/run.ts', 'It ends there (jobs/src/limits.ts:1).'),
      settled('web/src/doc/list.ts', 'It is caught (catch.ts:4).'),
      settled('jobs/src/run.ts', 'Refused (web/src/limits.ts:13).', { line: 1 }),
      settled('web/src/doc/list.ts', 'Refused (web/src/limits.ts:13), (web/src/limits.ts:13)'),
    ];
    const { places, answers: shown } = similarTo(claim, answers);
    expect(places.map(({ path, line }) => `${path}:${line}`)).toEqual([
      'web/src/limits.ts:13',
      'web/src/page/catch.ts:4',
      'jobs/src/limits.ts:1',
    ]);
    // Of the two that say the same, the one about a file nearby.
    expect(shown).toEqual([answers[3], answers[1], answers[0]]);
  });

  it('show no more than fits', () => {
    const many = PATHS.flatMap((path, index) =>
      [1, 2].map((line) => settled(path, `${'x '.repeat(900)} ${path}:${line}`, { line: index })),
    );
    const { places, answers } = similarTo({ ...claim, path: 'other/a.ts' }, many);
    expect(places).toHaveLength(4);
    expect(answers).toHaveLength(3);
    expect(showAnswers(answers).text.length).toBeLessThan(2_000);
  });
});
