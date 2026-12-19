import type { Finding } from '@bendyline/linie';
import { describe, expect, it } from 'vitest';
import { coverageLines, findingLines } from './format.ts';

const finding = (change: Partial<Finding> = {}): Finding => ({
  ...{ rule: 'ai/server-side-request-forgery', severity: 'high', confidence: 'medium' },
  ...{ title: 'Fetches any address', detail: 'It is not checked.', cwe: 'CWE-918' },
  ...{ path: 'worker.py', line: 14, evidence: 'requests.get(address)', fingerprint: 'f00d' },
  ...{ analyzer: 'ai-file-review', file: 'a'.repeat(64), place: 'source' },
  ...{ perhapsPreventedBy: null, triage: null },
  ...change,
});
const by = { path: 'web\u202e.py', line: 19, code: 'if host not in HOSTS:' };

describe('a finding that another file may prevent', () => {
  it('shows the line to check, with nothing hidden in it', () => {
    expect(findingLines([finding({ perhapsPreventedBy: by })])).toEqual([
      'HIGH  Fetches any address',
      '  worker.py:14',
      '  requests.get(address)',
      '  A model says: It is not checked.',
      '  Perhaps prevented by web\\u{202e}.py:19',
      '    if host not in HOSTS:',
      '  ai/server-side-request-forgery  id f00d',
      '',
    ]);
  });

  it('is not mixed up with the same finding without a note', () => {
    const lines = findingLines([finding(), finding({ path: 'b.py', perhapsPreventedBy: by })]);
    expect(lines.filter((line) => line.startsWith('HIGH'))).toHaveLength(2);
  });

  it('is counted in what a scan says', () => {
    const coverage = { files: 1, analyzed: 1, binary: 0, tooLarge: 0, failed: 0, pending: 0 };
    const review = { eligible: 1, reviewed: 1, skipped: 0, failed: 0, setAside: 0, models: ['m'] };
    const lines = (findings: Finding[]) => coverageLines({ coverage, review, findings });
    expect(lines([finding({ perhapsPreventedBy: by }), finding()])).toContain(
      '1 finding perhaps prevented by another file, as noted on each',
    );
    expect(lines([finding()]).join()).not.toContain('prevented');
  });
});
