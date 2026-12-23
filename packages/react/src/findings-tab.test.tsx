import type { Finding, LinieHost, Place, ScanResult, Severity, Triage } from '@bendyline/linie';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { FindingsTab, hiddenElsewhere } from './findings-tab.tsx';

let next = 0;
const finding = (place: Place, severity: Severity, triage: Triage | null = null) =>
  ({
    fingerprint: `finding-${next++}`,
    title: 'A finding',
    path: `${place}/file.ts`,
    line: 1,
    place,
    severity,
    triage,
    perhapsPreventedBy: null,
  }) as Finding;

const dismissed: Triage = { state: 'false-positive', note: '', decidedAt: 0 };

it('counts only what the Where filter hides', () => {
  const findings = [
    finding('source', 'high'),
    finding('test', 'high'),
    finding('vendored', 'low'),
    finding('generated', 'critical', dismissed),
  ];
  expect(hiddenElsewhere(findings, 'source', 'info')).toBe(2);
  expect(hiddenElsewhere(findings, 'test', 'info')).toBe(2);
  // Choosing Everywhere already shows them.
  expect(hiddenElsewhere(findings, 'all', 'info')).toBe(0);
});

it('leaves out what the severity filter would hide anyway', () => {
  const findings = [
    finding('test', 'info'),
    finding('test', 'medium'),
    finding('vendored', 'high'),
  ];
  expect(hiddenElsewhere(findings, 'source', 'info')).toBe(3);
  expect(hiddenElsewhere(findings, 'source', 'medium')).toBe(2);
  expect(hiddenElsewhere(findings, 'source', 'critical')).toBe(0);
});

it('says where the other findings are, as something to press', () => {
  const findings = [finding('test', 'high'), finding('vendored', 'low')];
  const html = renderToStaticMarkup(
    <FindingsTab
      host={{} as LinieHost}
      result={{ findings } as ScanResult}
      first={null}
      onDecide={() => {}}
    />,
  );
  expect(html).toContain(
    '<button type="button" class="linie-link">2 more findings outside source code</button>',
  );
});
