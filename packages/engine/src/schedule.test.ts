import type { CorpusSummary, Settings } from '@bendyline/linie';
import { expect, it } from 'vitest';
import { isDueForRecheck, mayReviewUnattended, nextToReview } from './index.ts';

const at = (hour: number) => new Date(2026, 0, 5, hour);
const settings = (reviewWhen: Settings['reviewWhen'], model: string | null = 'm') => ({
  model,
  modelName: null,
  elsewhere: null,
  reviewWhen,
  recheckDaily: true,
});

it('reviews unattended only when the user allowed it', () => {
  expect(mayReviewUnattended(settings('never'), at(23), false)).toBe(false);
  expect(mayReviewUnattended(settings('always'), at(12), false)).toBe(true);
  expect(mayReviewUnattended(settings('always'), at(12), true)).toBe(false);
  expect(mayReviewUnattended(settings('always', null), at(12), false)).toBe(false);
});

it('treats the night as 22:00 to 06:00', () => {
  const hours = Array.from({ length: 24 }, (_, hour) => hour);
  const allowed = hours.filter((hour) =>
    mayReviewUnattended(settings('overnight'), at(hour), false),
  );
  expect(allowed).toEqual([0, 1, 2, 3, 4, 5, 22, 23]);
});

it('takes turns, and passes over finished work', () => {
  const summary = (id: string, updatedAt: number, kind = 'folder') =>
    ({ corpus: { id, source: { kind } }, scan: { updatedAt } }) as CorpusSummary;
  const next = nextToReview([
    { summary: summary('finished', 1), remaining: 0 },
    { summary: summary('recent', 9), remaining: 5 },
    { summary: summary('waiting', 5), remaining: 5 },
  ]);
  expect(next?.corpus.id).toBe('waiting');
  expect(nextToReview([])).toBeNull();
  // What projects depend on waits for the projects, however long it has been waiting.
  const packages = { summary: summary('packages', 1, 'dependencies'), remaining: 9_000 };
  const project = { summary: summary('project', 9), remaining: 1 };
  expect(nextToReview([packages, project])?.corpus.id).toBe('project');
  expect(nextToReview([packages, { ...project, remaining: 0 }])?.corpus.id).toBe('packages');
});

it('checks packages and websites again after a day, unless the user turned that off', () => {
  const now = at(12);
  const hoursAgo = (hours: number) => now.getTime() - hours * 3_600_000;
  const summary = (kind: string, checkedAt: number | null, updatedAt: number | null) =>
    ({
      corpus: { source: { kind } },
      checkedAt,
      scan: updatedAt && { updatedAt },
    }) as CorpusSummary;
  const isDue = (...args: Parameters<typeof summary>) =>
    isDueForRecheck(settings('never'), summary(...args), now);

  expect(isDue('website', hoursAgo(25), hoursAgo(25))).toBe(true);
  expect(isDue('npm-project', hoursAgo(25), null)).toBe(true);
  expect(isDue('dependencies', hoursAgo(25), null)).toBe(true);
  expect(isDue('website', hoursAgo(23), hoursAgo(23))).toBe(false);
  // The last attempt failed, so the last good check is older.
  expect(isDue('website', hoursAgo(72), hoursAgo(1))).toBe(false);
  for (const kind of ['folder', 'release', 'git-range']) {
    expect(isDue(kind, hoursAgo(72), hoursAgo(72)), kind).toBe(false);
  }
  const off = { ...settings('always'), recheckDaily: false };
  expect(isDueForRecheck(off, summary('website', hoursAgo(72), null), now)).toBe(false);
});
