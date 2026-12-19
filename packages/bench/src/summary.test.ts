import type { BenchCaseOutcome, BenchPackManifest } from '@bendyline/gezel/eval';
import { describe, expect, it } from 'vitest';
import { compare, summarize } from './summary.ts';

const manifest = {
  families: [{ id: 'files', label: 'Files', weight: 1 }],
  tasks: [{ id: 'file-pairs', family: 'files', cases: [] }],
} as unknown as BenchPackManifest;

/** A real flaw for each letter: `+` found, `-` claimed only after the fix, `.` neither. */
const outcomes = (cases: string) =>
  [...cases].map((result, index) => ({
    taskId: 'file-pairs',
    caseId: `case-${index}`,
    usable: true,
    checks: [{ score: Number(result === '+'), weight: 1 }],
    metrics: { found: Number(result === '+'), appeared: Number(result === '-') },
    calls: [],
    ms: 0,
  })) as unknown as BenchCaseOutcome[];

describe('comparing arms on real flaws', () => {
  it('gives nothing to an arm that only claims more', () => {
    const [careful, eager] = [outcomes('+.......'), outcomes('+++..---')];
    expect(summarize(manifest, careful).score).toBeLessThan(summarize(manifest, eager).score ?? 0);
    expect(compare(manifest, careful, eager)).toMatchObject({ wins: 2, losses: 3, same: 3 });
    expect(compare(manifest, careful, eager).difference).toBeLessThan(0);
  });

  it('still credits one that finds more', () => {
    const { wins, losses, difference } = compare(manifest, outcomes('+...'), outcomes('+++.'));
    expect([wins, losses, difference]).toEqual([2, 0, 50]);
  });
});
