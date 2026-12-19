import type { CorpusSummary } from '@bendyline/linie';
import { expect, it } from 'vitest';
import { inFamilies, progressText } from './text.ts';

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

it('says when a scan is busy with the dependencies', () => {
  const step = { stage: 'checking', done: 1, total: 1200 } as const;
  const total = (1200).toLocaleString();
  expect(progressText(step)).toBe(`Checking files: 1 of ${total}`);
  expect(progressText({ ...step, part: 'dependencies' })).toBe(
    `Dependencies, checking files: 1 of ${total}`,
  );
});
