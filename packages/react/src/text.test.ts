import type { CorpusSummary } from '@bendyline/linie';
import { expect, it } from 'vitest';
import { inFamilies, partLabel, progressText, unreadText } from './text.ts';

it('lists what a project depends on right after that project', () => {
  const corpus = (name: string, kind: string, path: string) =>
    ({ corpus: { id: name, name, source: { kind, path } } }) as unknown as CorpusSummary;
  const names = inFamilies([
    corpus('a', 'folder', '/a'),
    corpus('a b', 'folder', '/a b'),
    corpus('a dependencies', 'dependencies', '/a'),
    corpus('lock', 'npm-project', '/a'),
    // Its project is gone, which must not hide it.
    corpus('z dependencies', 'dependencies', '/z'),
  ]).map((summary) => summary.corpus.name);
  expect(names).toEqual(['a', 'a dependencies', 'a b', 'lock', 'z dependencies']);
});

it('lists the comparisons of a project with its parts, and names each by what it compares', () => {
  const corpus = (name: string, source: object) =>
    ({ corpus: { id: name, name, source } }) as unknown as CorpusSummary;
  const all = [
    corpus('a', { kind: 'folder', path: '/a' }),
    corpus('b', { kind: 'folder', path: '/b' }),
    corpus('a range', { kind: 'git-range', path: '/a', base: 'main', head: 'topic' }),
    corpus('a work', { kind: 'git-work', path: '/a', staged: false }),
    corpus('a staged', { kind: 'git-work', path: '/a', staged: true }),
    corpus('a pull', {
      kind: 'pull-request',
      path: '/a',
      host: 'github.com',
      owner: 'o',
      repo: 'r',
      number: 7,
    }),
  ];
  const families = inFamilies(all);
  expect(families.map(({ corpus }) => corpus.name)).toEqual([
    'a',
    'a range',
    'a work',
    'a staged',
    'a pull',
    'b',
  ]);
  expect(families.map(({ corpus }) => partLabel(corpus))).toEqual([
    'a',
    'topic compared with main',
    'Not committed',
    'Staged changes',
    'Pull request 7',
    'b',
  ]);
});

it('says when a scan is busy with the dependencies', () => {
  const step = { stage: 'checking', done: 1, total: 1200 } as const;
  const total = (1200).toLocaleString();
  expect(progressText(step)).toBe(`Checking files: 1 of ${total}`);
  expect(progressText({ ...step, part: 'dependencies' })).toBe(
    `Checking dependencies. Checking files: 1 of ${total}`,
  );
});

it('names the step in which other scanners check files', () => {
  expect(progressText({ stage: 'scanning', done: 3, total: 9 })).toBe(
    'Checking files with other scanners: 3 of 9',
  );
});

it('says what could not be read in a document, with nothing hidden in the names', () => {
  expect(
    unreadText([
      { reason: 'picture', count: 7, names: ['Slide 1', 'Slide\u202e 2'] },
      { reason: 'macros', count: 1, names: ['ppt/vbaProject.bin'] },
    ]),
  ).toBe(
    '7 parts with pictures (Slide 1, Slide\\u{202e} 2 and more); 1 set of macros (ppt/vbaProject.bin)',
  );
});
