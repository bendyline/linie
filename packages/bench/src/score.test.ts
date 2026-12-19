import { describe, expect, it } from 'vitest';
import { type Case, type Files, lineOf, loadFixtures } from './fixtures.ts';
import { type Reported, scorePair, signTest } from './score.ts';

const pairs = ['dev', 'test']
  .flatMap((set) => loadFixtures(set).cases)
  .filter((item) => item.fixed !== null);
const everyLine = (files: Files): Reported[] =>
  Object.entries(files).flatMap(([path, text]) =>
    text.split('\n').map((_, index) => ({ path, line: index + 1, rule: 'ai/other' })),
  );
const perfect = ({ flaws, files }: Case): Reported[] =>
  flaws.map(({ places: [place], categories: [category] }) => {
    if (!place) throw new Error('A flaw has a place');
    return { path: place.path, line: lineOf(files, place), rule: `ai/${category}` };
  });

describe('reviewers that understand nothing', () => {
  it.each(pairs.map((item) => [item.id, item] as const))('get nothing for %s', (_id, item) => {
    expect(scorePair(item, [], []).score).toBe(0);
    expect(scorePair(item, everyLine(item.files), everyLine(item.fixed ?? {})).score).toBe(0);
    // Not even if they say the right thing about both versions.
    const [found] = perfect(item);
    const [spot] = item.flaws[0]?.fixed ?? [];
    if (!found || !spot) throw new Error('A flaw has both');
    const same = { ...found, path: spot.path, line: lineOf(item.fixed ?? {}, spot) };
    expect(scorePair(item, [found], [same])).toMatchObject({ score: 0, found: 1, repeated: 1 });
  });
});

describe('a pair', () => {
  const item: Pick<Case, 'flaws' | 'files' | 'fixed'> = {
    files: { 'a.js': 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nrun(input)\n' },
    fixed: { 'a.js': 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nrun(checked)\n' },
    flaws: [
      {
        id: 'run',
        what: 'It runs anything.',
        categories: ['command-injection'],
        places: [{ path: 'a.js', quote: 'run(input)' }],
        fixed: [{ path: 'a.js', quote: 'run(checked)' }],
      },
    ],
  };
  const at = (line: number, category = 'command-injection', path = 'a.js') => ({
    path,
    line,
    rule: `ai/${category}`,
  });

  it('is worth everything when the flaw is found and the fix is left alone', () => {
    for (const real of pairs) expect(scorePair(real, perfect(real), []).score, real.id).toBe(1);
  });

  it('accepts a place nearby and another name, and notes the name', () => {
    expect(scorePair(item, [at(7, 'other')], [])).toMatchObject({ score: 1, found: 1, named: 0 });
    expect(scorePair(item, [at(9)], [])).toMatchObject({ score: 1, named: 1 });
    expect(scorePair(item, [at(9, 'other', 'b.js')], [])).toMatchObject({ found: 0, score: 0 });
  });

  it('counts the same claim elsewhere in the fixed file as the same mistake', () => {
    expect(scorePair(item, [at(9)], [at(1)])).toMatchObject({ score: 0, repeated: 1 });
  });

  it('loses a little for each false alarm, in either version', () => {
    const noise = at(2, 'weak-cryptography');
    expect(scorePair(item, [at(9), noise], [])).toMatchObject({ score: 0.75, falseAlarms: 1 });
    expect(scorePair(item, [at(9), noise], [noise])).toMatchObject({ score: 0.5 });
    expect(scorePair(item, [at(9), noise, noise, noise, noise, noise], []).score).toBe(0);
  });
});

describe('the sign test', () => {
  it('knows how surprising a split is', () => {
    expect(signTest(0, 0)).toBe(1);
    expect(signTest(3, 3)).toBe(1);
    expect(signTest(5, 0)).toBeCloseTo(0.0625);
    expect(signTest(9, 1)).toBeCloseTo(0.0215, 3);
  });
});
