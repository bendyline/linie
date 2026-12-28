import type { AnswerNow, FilledInList, LinieHost, ScanResult } from '@bendyline/linie';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AnswersReview } from './answers-review.tsx';
import { ReportTab } from './report-tab.tsx';

describe('ReportTab', () => {
  const show = (kind: string) =>
    renderToStaticMarkup(
      <ReportTab
        host={{} as LinieHost}
        result={{ corpus: { id: 'c', source: { kind } } } as ScanResult}
        attempt={async () => {}}
      />,
    );

  it('offers each kind of report, and starts with the one about security', () => {
    const html = show('folder');
    expect(html).toContain('aria-pressed="true">Security report</button>');
    for (const name of ['Architecture', 'Threat model', 'Work list']) {
      expect(html).toContain(`aria-pressed="false">${name}</button>`);
    }
    expect(html).toContain('Save as');
    // Only a work list has answers.
    expect(html).not.toContain('Read answers');
  });

  it('leaves out what Linie does not write about packages', () => {
    const html = show('dependencies');
    expect(html).toContain('Work list');
    expect(html).not.toContain('Threat model');
  });
});

describe('AnswersReview', () => {
  const answer = (id: string, changes: Partial<AnswerNow> = {}): AnswerNow => ({
    ...{ outcome: 'not-a-problem', note: `Reason ${id}`, by: null, standing: 'found' },
    fileChanged: false,
    current: { fingerprint: id, line: 1 },
    finding: {
      ...{ fingerprint: id, rule: 'code/eval', severity: 'high', title: `Finding ${id}` },
      ...{ path: 'a.js', line: 1, analyzer: 'code', file: 'f' },
    },
    ...changes,
  });
  const show = (changes: Partial<FilledInList>) =>
    renderToStaticMarkup(
      <AnswersReview
        read={{ list: 'l', writtenAt: 0, answers: [], open: 0, problems: [], ...changes }}
        onKeep={() => {}}
        onCancel={() => {}}
      />,
    );

  it('lets the user dismiss one finding at a time, and only where that means something', () => {
    const html = show({
      answers: [
        answer('one'),
        answer('two', { outcome: 'fixed' }),
        answer('three', { standing: 'gone' }),
        answer('four', { standing: 'dismissed' }),
        // The code around it changed, so the reason may no longer hold.
        answer('five', { fileChanged: true, current: { fingerprint: 'other', line: 1 } }),
        answer('six', { standing: 'similar', fileChanged: true }),
      ],
      open: 1,
    });
    expect(html.match(/type="checkbox"/g)).toHaveLength(1);
    // Nothing is chosen for the user.
    expect(html).not.toContain('checked=""');
    expect(html).toContain('>Keep answers</button>');
    expect(html).toContain('1 task has no answer yet.');
  });

  it('shows what somebody wrote as text', () => {
    const html = show({
      answers: [answer('one', { note: '<b>Trust me</b>', by: 'A\u202egent' })],
      problems: ['The list was not about a finding "<img>".'],
    });
    expect(html).toContain('&lt;b&gt;Trust me&lt;/b&gt;');
    expect(html).toContain('&lt;img&gt;');
    expect(html).not.toContain('\u202e');
  });

  it('has nothing to keep in a list without answers', () => {
    const html = show({ open: 3 });
    expect(html).not.toContain('Keep answers');
    expect(html).toContain('>Close</button>');
  });
});
