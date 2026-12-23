import type { CorpusSummary, ScanProgress } from '@bendyline/linie';
import { expect, it } from 'vitest';
import { busyAfter } from './busy.ts';

const reviewing: ScanProgress = { stage: 'reviewing', done: 0, total: 1 };
const checking: ScanProgress = { stage: 'checking', done: 3, total: 9 };
const summary = (id: string, progress: ScanProgress | null) =>
  ({ corpus: { id }, progress }) as CorpusSummary;

it('learns of work that runs, as a window does that opened during a scan', () => {
  const busy = busyAfter(new Map(), [summary('a', reviewing), summary('b', null)], 1, new Map());
  expect([...busy]).toEqual([['a', reviewing]]);
});

it('forgets work that the host no longer runs', () => {
  const busy = busyAfter(new Map([['a', reviewing]]), [summary('a', null)], 2, new Map([['a', 1]]));
  expect(busy.size).toBe(0);
});

it('keeps what an event said after the question was asked', () => {
  const current = new Map([['a', checking]]);
  // The scan started after the host answered that nothing ran.
  expect(busyAfter(current, [summary('a', null)], 1, new Map([['a', 2]])).get('a')).toBe(checking);
  // It ended after the host answered that it ran.
  expect(busyAfter(new Map(), [summary('a', checking)], 1, new Map([['a', 2]])).size).toBe(0);
});

it('forgets a corpus that is gone', () => {
  expect(busyAfter(new Map([['gone', reviewing]]), [], 1, new Map()).size).toBe(0);
});
