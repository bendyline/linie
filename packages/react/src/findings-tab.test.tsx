import type {
  Finding,
  KeptAnswer,
  LinieHost,
  Place,
  ScanResult,
  Severity,
  Triage,
} from '@bendyline/linie';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { FindingDetail } from './finding-detail.tsx';
import { FindingsTab, hiddenElsewhere } from './findings-tab.tsx';
import { InvestigateFrom } from './investigate/investigate-from.ts';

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
      onForget={() => {}}
      onDecide={() => {}}
    />,
  );
  expect(html).toContain(
    '<button type="button" class="linie-link">2 more findings outside source code</button>',
  );
});

it('offers a conversation only about a file that a model may see', () => {
  const show = (path: string) =>
    renderToStaticMarkup(
      <InvestigateFrom.Provider value={(from) => (from === '.git/config' ? null : () => {})}>
        <FindingDetail
          finding={{ ...finding('source', 'high'), detail: '', evidence: '', rule: 'a/b', path }}
          onForget={() => {}}
          onDecide={() => {}}
        />
      </InvestigateFrom.Provider>,
    );
  expect(show('src/a.ts')).toContain('Investigate with AI…');
  expect(show('.git/config')).not.toContain('Investigate with AI…');
});

it('shows what was said about a finding, which decides nothing', () => {
  const item = { ...finding('source', 'high'), detail: '', evidence: '', rule: 'a/b' };
  const answer = {
    ...{ outcome: 'not-a-problem', note: 'Only tests call it\u202e', by: 'Agent', keptAt: 0 },
    ...{ finding: item, standing: 'found', fileChanged: false, current: item },
  } as KeptAnswer;
  const html = renderToStaticMarkup(
    <FindingDetail finding={item} answer={answer} onForget={() => {}} onDecide={() => {}} />,
  );
  expect(html).toContain('<strong>Not a problem</strong>, says Agent');
  expect(html).toContain('Linie still finds it.');
  expect(html).not.toContain('\u202e');
  // The user still decides, and nothing says that they did.
  expect(html).toContain('Accept the risk');
  expect(html).not.toContain('Dismissed as');
  // The note is there to agree with, as long as it is about this code.
  expect(html).toContain('value="Only tests call it');
  const old = { ...answer, fileChanged: true, finding: { ...answer.finding, fingerprint: 'old' } };
  const later = renderToStaticMarkup(
    <FindingDetail finding={item} answer={old} onForget={() => {}} onDecide={() => {}} />,
  );
  expect(later).toContain('changed since this was said');
  expect(later).toContain('value=""');
});
