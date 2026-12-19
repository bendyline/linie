import type { CorpusSummary } from '@bendyline/linie';
import { expect, it } from 'vitest';
import { worstFirst } from './home.tsx';

it('puts what is most serious first, and keeps the order of the rest', () => {
  const none = { info: 0, low: 0, medium: 0, high: 0, critical: 0 };
  const summary = (name: string, open: object) =>
    ({ corpus: { name }, open: { ...none, ...open } }) as CorpusSummary;
  const sorted = worstFirst([
    summary('fine', {}),
    summary('many small', { low: 90 }),
    summary('also fine', {}),
    summary('one critical', { critical: 1 }),
    summary('two high', { high: 2, low: 1 }),
  ]);
  expect(sorted.map(({ corpus }) => corpus.name)).toEqual([
    'one critical',
    'two high',
    'many small',
    'fine',
    'also fine',
  ]);
});
