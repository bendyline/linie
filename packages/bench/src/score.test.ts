import { describe, expect, it } from 'vitest';
import { type Case, type Files, lineOf, loadFixtures } from './fixtures.ts';
import { type Reported, funnel, scorePair, scoreReal, signTest, wasSeen } from './score.ts';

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

  it('counts the same claim about the fixed place as the same mistake', () => {
    expect(scorePair(item, [at(9)], [at(7)])).toMatchObject({ score: 0, repeated: 1 });
    // Also under a wrong name, when it is the same one.
    const misnamed = at(9, 'weak-cryptography');
    expect(scorePair(item, [misnamed], [misnamed])).toMatchObject({ score: 0, repeated: 1 });
    // Elsewhere in the file it is another claim of the same kind, as it is before the fix.
    expect(scorePair(item, [at(9)], [at(1)])).toMatchObject({
      ...{ score: 0.75, repeated: 0, falseAlarms: 1 },
    });
    expect(scorePair(item, [at(1)], [])).toMatchObject({ score: 0, found: 0 });
  });

  it('sets apart what the key says is another weakness in the same lines', () => {
    const [flaw] = item.flaws;
    if (!flaw) throw new Error('There is a flaw');
    const keyed = { ...item, flaws: [{ ...flaw, others: ['starting with a dash'] }] };
    const other = { ...at(9), title: 'A name Starting with a dash is an option' };
    const real = { ...at(9), title: 'The name ends up in a shell command' };
    expect(scorePair(keyed, [real], [other])).toMatchObject({
      ...{ score: 0.75, repeated: 0, falseAlarms: 1 },
    });
    expect(scorePair(keyed, [real], [real])).toMatchObject({ score: 0, repeated: 1 });
    // Who makes only the other claim has not found the flaw, and it is one mistake in both.
    expect(scorePair(keyed, [other], [other])).toMatchObject({
      ...{ score: 0, found: 0, repeated: 0, falseAlarms: 1 },
    });
  });

  it('does not take another problem in the same place for the same mistake', () => {
    // Also when both were reported before the fix.
    const other = at(9, 'denial-of-service');
    expect(scorePair(item, [at(9), other], [other])).toMatchObject({ score: 0.75, repeated: 0 });
    expect(scorePair(item, [at(9)], [at(9, 'denial-of-service')])).toMatchObject({
      ...{ score: 0.75, repeated: 0, falseAlarms: 1 },
    });
  });

  it('tells notes on wrong claims from notes on the flaw', () => {
    const by = { path: 'b.js', line: 1, code: 'check(input)' };
    const note = <Claim extends object>(claim: Claim) => ({ ...claim, perhapsPreventedBy: by });
    const [flaw, noise] = [at(9), at(2, 'weak-cryptography')];
    expect(scorePair(item, [flaw, note(noise)], [note(flaw)])).toMatchObject({
      ...{ wrongClaims: 2, wrongNoted: 2, doubted: 0 },
    });
    expect(scorePair(item, [note(flaw), noise], [])).toMatchObject({
      ...{ score: 0.75, wrongClaims: 1, wrongNoted: 0, doubted: 1 },
    });
    // A reader still sees the flaw when another claim about it has no note.
    expect(scorePair(item, [note(flaw), flaw], []).doubted).toBe(0);
  });

  it('tells whether the severity fits the flaw, and how loud the wrong claims are', () => {
    const [flaw] = item.flaws;
    if (!flaw) throw new Error('There is a flaw');
    const known = {
      ...item,
      flaws: [{ ...flaw, severity: ['high' as const, 'critical' as const] }],
    };
    const rated = (severity: 'low' | 'high', line = 9) => ({ ...at(line), severity });
    expect(scorePair(known, [rated('high')], [])).toMatchObject({
      rated: 1,
      ratedWell: 1,
      loud: 0,
    });
    expect(scorePair(known, [rated('low')], [])).toMatchObject({ rated: 1, ratedWell: 0 });
    // A flaw that nobody found or whose severity nobody wrote down has none to judge.
    expect(scorePair(known, [], [])).toMatchObject({ rated: 0, ratedWell: 0 });
    expect(scorePair(item, [rated('high')], [])).toMatchObject({ rated: 0 });
    // One elsewhere, and one that is still there after the fix.
    expect(scorePair(known, [rated('high', 1)], [rated('low')])).toMatchObject({
      ...{ wrongClaims: 2, loud: 1 },
    });
  });

  it('loses a little for each false alarm, in either version', () => {
    const noise = at(2, 'weak-cryptography');
    expect(scorePair(item, [at(9), noise], [])).toMatchObject({ score: 0.75, falseAlarms: 1 });
    expect(scorePair(item, [at(9)], [noise])).toMatchObject({ score: 0.75, falseAlarms: 1 });
    // It is one mistake when it is made about both.
    expect(scorePair(item, [at(9), noise], [noise])).toMatchObject({ score: 0.75 });
    const other = at(6, 'race-condition');
    expect(scorePair(item, [at(9), noise], [other])).toMatchObject({ score: 0.5 });
    expect(scorePair(item, [at(9), noise, noise, noise, noise, noise], []).score).toBe(0);
  });
});

describe('a flaw from a real project', () => {
  const item: Pick<Case, 'flaws' | 'files' | 'fixed'> = {
    files: { 'a.js': 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nmerge(input)\n' },
    fixed: { 'a.js': 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nmergeSafely(input)\n' },
    flaws: [
      {
        id: 'merge',
        what: 'It merges anything.',
        categories: ['denial-of-service'],
        places: [{ path: 'a.js', quote: 'merge(input)' }],
        fixed: [{ path: 'a.js', quote: 'mergeSafely(input)' }],
      },
    ],
  };
  const claim = (evidence: string, line = 9, rule = 'ai/denial-of-service') => ({
    ...{ path: 'a.js', line, rule, evidence },
  });
  const other = claim('eight', 8);

  it('is found when the claim about it goes away with the fix', () => {
    // Another claim of the same kind stays, and may well be right.
    const result = scoreReal(item, [claim('merge(input)'), other], [other]);
    expect(result).toMatchObject({ score: 1, found: 1, appeared: 0, claims: 3 });
  });

  it('is not found by a claim that stays, has another name, or is elsewhere', () => {
    expect(scoreReal(item, [other], [other])).toMatchObject({ score: 0, found: 1, repeated: 1 });
    const misnamed = claim('merge(input)', 9, 'ai/data-exposure');
    expect(scoreReal(item, [misnamed], [])).toMatchObject({ score: 0, found: 0 });
    expect(scoreReal(item, [claim('one', 1)], [])).toMatchObject({ score: 0 });
    expect(scoreReal(item, [], [])).toMatchObject({ score: 0 });
  });

  it('counts a claim about several lines once, and looks at each line', () => {
    const far = { ...claim('one', 1), alsoAt: [9] };
    expect(scoreReal(item, [far], [])).toMatchObject({ score: 1, found: 1, claims: 1 });
    // The fixed version gets the same claim, only after another line. So it did not go away.
    const still = { ...claim('one', 1), alsoAt: [8] };
    expect(scoreReal(item, [other], [still])).toMatchObject({ score: 0, found: 1, repeated: 1 });
  });

  it('shows how much is luck, from claims that appear with the fix', () => {
    const result = scoreReal(item, [], [claim('mergeSafely(input)')]);
    expect(result).toMatchObject({ score: 0, appeared: 1 });
  });
});

describe('a flaw that was seen', () => {
  const [item] = pairs;
  if (!item) throw new Error('There are pairs');
  const [found] = perfect(item);
  if (!found) throw new Error('A pair has a flaw');

  it('counts also when a second look set it aside', () => {
    expect(wasSeen(item, [found], [])).toBe(1);
    expect(wasSeen(item, [], [found])).toBe(1);
    expect(wasSeen(item, [], [{ ...found, path: 'elsewhere.js' }])).toBe(0);
  });
});

describe('where a flaw that spans files was lost', () => {
  const item: Pick<Case, 'flaws' | 'files'> = {
    files: {
      'web.js': 'import { make } from "./make.js";\nget("/x", (q) => make(q.name));\n',
      'make.js': 'import { run } from "./run.js";\nexport const make = (name) => run(name);\n',
      'run.js': 'export const run = (name) => exec("convert " + name);\n',
      'other.js': 'export const other = 1;\n',
    },
    flaws: [
      {
        id: 'run',
        what: 'It runs anything.',
        categories: ['command-injection'],
        places: [{ path: 'run.js', quote: 'exec("convert " + name)' }],
        fixed: [{ path: 'run.js', quote: 'exec' }],
        route: ['web.js', 'make.js', 'run.js'],
      },
    ],
  };
  const finding = { path: 'run.js', line: 1, rule: 'ai/command-injection' };

  it('says nothing without an assessment', () => {
    expect(funnel(item, null)).toBeNull();
    expect(funnel({ ...item, flaws: [] }, { threats: [], findings: [], read: null })).toBeNull();
  });

  it('wants a threat about a file of the flaw and another on its way', () => {
    const hub = { threats: [{ paths: ['run.js', 'other.js'] }], findings: [], read: null };
    expect(funnel(item, hub)).toMatchObject({ aimed: 0, routeShown: 1 / 3 });
  });

  it('tells a threat that missed from one that saw part of the way', () => {
    const elsewhere = { threats: [{ paths: ['other.js', 'web.js'] }], findings: [], read: null };
    expect(funnel(item, elsewhere)).toEqual({ aimed: 0, routeShown: 1 / 3, byAssessment: 0 });
    const aimed = { threats: [{ paths: ['make.js', 'run.js'] }], findings: [finding], read: null };
    expect(funnel(item, aimed)).toEqual({ aimed: 1, routeShown: 2 / 3, byAssessment: 1 });
  });

  it('counts what the tools read', () => {
    const read = ['web.js', 'make.js', 'run.js'];
    expect(funnel(item, { threats: [], findings: [], read })).toMatchObject({ routeShown: 1 });
  });
});

describe('a system case', () => {
  const host = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\n';
  const item: Pick<Case, 'flaws' | 'files' | 'fixed' | 'changed'> = {
    files: { 'a.js': `${host}run(input)\n`, 'host.js': host },
    fixed: { 'a.js': `${host}run(checked)\n`, 'host.js': host },
    changed: ['a.js'],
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
  const at = (line: number, path = 'a.js', category = 'command-injection') => ({
    path,
    line,
    rule: `ai/${category}`,
  });

  it('counts a claim about the host apart, as every case on it would pay for it', () => {
    const aboutHost = at(2, 'host.js', 'path-traversal');
    expect(scorePair(item, [at(9), aboutHost], [aboutHost])).toMatchObject({
      score: 1,
      falseAlarms: 0,
      hostClaims: 1,
    });
    // Only in one version, it is about the change after all.
    expect(scorePair(item, [at(9), aboutHost], [])).toMatchObject({ score: 0.75, hostClaims: 0 });
    // In a file that the case changes, it counts as before.
    const aboutChange = at(2, 'a.js', 'path-traversal');
    expect(scorePair(item, [at(9), aboutChange], [aboutChange])).toMatchObject({ score: 0.75 });
    // A reviewer that claims everything still gets nothing.
    expect(scorePair(item, [at(9)], [at(9)])).toMatchObject({ score: 0, repeated: 1 });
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
