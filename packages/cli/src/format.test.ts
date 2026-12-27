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
    const coverage = {
      files: 1,
      analyzed: 1,
      documents: 0,
      partlyRead: 0,
      binary: 0,
      tooLarge: 0,
      failed: 0,
      pending: 0,
    };
    const review = {
      ...{ eligible: 1, reviewed: 1, outdated: 0, skipped: 0, failed: 0, setAside: 0 },
      models: ['m'],
    };
    const lines = (findings: Finding[]) =>
      coverageLines({ coverage, scanners: [], review, findings });
    expect(lines([finding({ perhapsPreventedBy: by }), finding()])).toContain(
      '1 finding perhaps prevented by another file, as noted on each',
    );
    expect(lines([finding()]).join()).not.toContain('prevented');
  });
});

describe('documents', () => {
  const coverage = {
    ...{ files: 9, analyzed: 9, documents: 1, partlyRead: 0 },
    ...{ binary: 0, tooLarge: 0, failed: 0, pending: 0 },
  };
  const lines = (change: Partial<typeof coverage>) =>
    coverageLines({
      ...{ coverage: { ...coverage, ...change }, scanners: [], review: null, findings: [] },
    });

  it('say that only their text was checked', () => {
    expect(lines({})).toEqual(['Checked 9 of 9 files', '1 document checked as text only']);
    expect(lines({ documents: 5, partlyRead: 2 })).toContain(
      '5 documents checked as text only, 2 with parts that Linie cannot read, such as pictures or macros',
    );
    expect(lines({ documents: 0 })).toEqual(['Checked 9 of 9 files']);
  });

  it('name the place of a finding, with nothing hidden in it', () => {
    const inDocument = finding({ path: 'talk.pptx', line: 5, where: 'Sheet "a\u202eb"' });
    expect(findingLines([inDocument])).toContain('  talk.pptx:5 (Sheet "a\\u{202e}b")');
  });
});
