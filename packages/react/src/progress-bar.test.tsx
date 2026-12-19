import { expect, it } from 'vitest';
import { progressLabel } from './progress-bar.tsx';

it('says how much of a download is done', () => {
  const label = (done: number, total: number) =>
    progressLabel({ message: 'downloading', percent: 50, bytes: { done, total } });
  expect(label(8_379_024_123, 16_500_000_000)).toBe('8.4 GB of 16.5 GB');
  expect(label(0, 900_000_000)).toBe('0 B of 900.0 MB');
});

it('says what else is going on when there is nothing to count', () => {
  const progress = { message: 'verifying', bytes: null };
  expect(progressLabel({ ...progress, percent: 40.4 })).toBe('verifying: 40%');
  expect(progressLabel({ ...progress, percent: null })).toBe('verifying');
});
