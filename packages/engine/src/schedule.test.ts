import type { CorpusSummary, Settings } from '@bendyline/linie';
import { expect, it } from 'vitest';
import { mayReviewUnattended, nextToReview } from './index.ts';

const at = (hour: number) => new Date(2026, 0, 5, hour);
const settings = (reviewWhen: Settings['reviewWhen'], model: string | null = 'm') => ({
  model,
  reviewWhen,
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
  const summary = (id: string, updatedAt: number) =>
    ({ corpus: { id }, scan: { updatedAt } }) as CorpusSummary;
  const next = nextToReview([
    { summary: summary('finished', 1), remaining: 0 },
    { summary: summary('recent', 9), remaining: 5 },
    { summary: summary('waiting', 5), remaining: 5 },
  ]);
  expect(next?.corpus.id).toBe('waiting');
  expect(nextToReview([])).toBeNull();
});
