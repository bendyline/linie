import type { CorpusSummary } from '@bendyline/linie';
import { describe, expect, it } from 'vitest';
import { standing } from './sidebar.tsx';
import { ago } from './text.ts';

const NONE = { info: 0, low: 0, medium: 0, high: 0, critical: 0 };

function summary(change: Partial<CorpusSummary>): CorpusSummary {
  return { files: 10, open: NONE, unchecked: 0, ...change } as CorpusSummary;
}

describe('standing', () => {
  it('names the most serious kind of finding', () => {
    expect(standing(summary({ open: { ...NONE, low: 3, high: 2 } }))).toBe('5 findings, 2 high');
  });

  it('does not call a folder clean before every file was checked', () => {
    expect(standing(summary({ files: null }))).toBe('Not checked yet');
    expect(standing(summary({ unchecked: 4 }))).toBe('No findings, 4 files not checked');
    expect(standing(summary({}))).toBe('No findings');
  });
});

it('tells how long ago something was', () => {
  const now = Date.UTC(2026, 0, 2);
  expect(ago(now - 10_000, now)).toBe('just now');
  expect(ago(now - 5 * 60_000, now)).toBe('5 minutes ago');
});
