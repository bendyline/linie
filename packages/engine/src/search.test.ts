import type { Finding } from '@bendyline/linie';
import { expect, it } from 'vitest';
import { type Searched, search } from './search.ts';

const finding = (title: string, path: string, change: Partial<Finding> = {}) =>
  ({
    fingerprint: title,
    title,
    path,
    rule: 'weakness/x',
    severity: 'medium',
    line: 1,
    triage: null,
    ...change,
  }) as Finding;

const corpus = (name: string, findings: Finding[], files: string[]): Searched => ({
  corpus: {
    id: name,
    name,
    source: { kind: 'folder', path: `/code/${name}` },
  } as Searched['corpus'],
  findings,
  files: files.map((path) => ({ path })),
});

const all = [
  corpus(
    'harbour',
    [
      finding('Builds a shell command', 'src/tides.js'),
      finding('Runs text as code', 'src/rules.js', { severity: 'critical' }),
      finding('Dismissed shell', 'src/old.js', { triage: {} as Finding['triage'] }),
    ],
    ['src/tides.js', 'tides/readme.md', 'tides/a.js', 'SRC/Tides-Cache.js'],
  ),
  corpus('tides-site', [], ['index.html']),
];

it('finds projects, open findings and files', () => {
  const found = search(all, 'tides');
  expect(found.corpora).toEqual([{ corpusId: 'tides-site', name: 'tides-site' }]);
  expect(found.findings.map(({ title }) => title)).toEqual(['Builds a shell command']);
  // Files with that name come before files in a folder with that name.
  expect(found.files.map(({ path }) => path)).toEqual([
    'src/tides.js',
    'SRC/Tides-Cache.js',
    'tides/a.js',
    'tides/readme.md',
  ]);
});

it('wants every word, in any order, and puts the worst first', () => {
  expect(search(all, 'js tides src').files).toHaveLength(2);
  expect(search(all, 'weakness').findings.map(({ severity }) => severity)).toEqual([
    'critical',
    'medium',
  ]);
  expect(search(all, 'shell').findings).toHaveLength(1);
});

it('says how much it left out, and finds nothing for nothing', () => {
  const many = corpus(
    'many',
    [],
    Array.from({ length: 50 }, (_, n) => `file${n}.js`),
  );
  const found = search([many], 'file');
  expect(found.files).toHaveLength(8);
  expect(found.totals.files).toBe(50);
  expect(search(all, '  ').totals).toEqual({ corpora: 0, findings: 0, files: 0 });
});
