import {
  type FilledInList,
  type LinieHost,
  REPORT_KINDS,
  type ReportFormat,
  type ReportType,
  type ScanResult,
  reportTypesFor,
} from '@bendyline/linie';
import { useEffect, useState } from 'react';
import { AnswersReview } from './answers-review.tsx';
import { Markdown } from './markdown.tsx';
import { SaveMenu } from './save-menu.tsx';
import { amount } from './text.ts';

/** A work list is for others than a report is. */
const FOR_TASKS = {
  md: 'For an AI agent or a person to fill in. Linie can read it back.',
  json: 'The same for a program that hands out the tasks. Linie can read it back too.',
};

export interface ReportTabProps {
  host: LinieHost;
  result: ScanResult;
  attempt(work: () => Promise<unknown>): Promise<void>;
}

/** The reports about a scan, one at a time, and the way back in for a work list. */
export function ReportTab({ host, result, attempt }: ReportTabProps) {
  const { id, source } = result.corpus;
  const [type, setType] = useState<ReportType>('summary');
  const [report, setReport] = useState<string | null>(null);
  /** What came of the last button, in a sentence. */
  const [news, setNews] = useState<string | null>(null);
  const [read, setRead] = useState<FilledInList | null>(null);
  const kind = REPORT_KINDS[type];

  useEffect(() => {
    let current = true;
    void attempt(async () => {
      const text = await host.getReport(result.corpus.id, type);
      if (current) setReport(text);
    });
    return () => {
      current = false;
    };
  }, [host, result, type, attempt]);

  const choose = (next: ReportType) => {
    setType(next);
    setReport(null);
    setNews(null);
    setRead(null);
  };
  const save = (format: ReportFormat) =>
    attempt(async () => {
      const path = await host.saveReport(id, type, format);
      if (path) setNews(`Saved to ${path}`);
    });
  const readAnswers = () =>
    attempt(async () => {
      const list = await host.readWorkList(id);
      if (!list) return;
      setNews(null);
      setRead(list);
    });
  const keep = (list: FilledInList, dismiss: string[]) =>
    attempt(async () => {
      await host.keepAnswers(id, list.list, dismiss);
      setRead(null);
      setNews(
        `Kept ${amount(list.answers.length, 'answer')}${dismiss.length > 0 ? ` and dismissed ${amount(dismiss.length, 'finding')}` : ''}.`,
      );
    });

  return (
    <section className="linie-report" aria-label="Report">
      <div className="linie-report-bar">
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for parts of a form */}
        <div role="group" aria-label="Which report">
          {reportTypesFor(source).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={value === type}
              onClick={() => choose(value)}
            >
              {REPORT_KINDS[value].name}
            </button>
          ))}
        </div>
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for parts of a form */}
        <div role="group" aria-label="With this report">
          {type === 'tasks' && (
            <button type="button" onClick={readAnswers}>
              Read answers…
            </button>
          )}
          <SaveMenu
            formats={kind.formats}
            texts={type === 'tasks' ? FOR_TASKS : undefined}
            onSave={save}
          />
        </div>
      </div>
      <p className="linie-report-about">
        {news ? <output className="linie-saved">{news}</output> : kind.what}
      </p>
      <div className="linie-report-page">
        {read ? (
          <AnswersReview
            key={read.list}
            read={read}
            onKeep={(dismiss) => keep(read, dismiss)}
            onCancel={() => setRead(null)}
          />
        ) : (
          report !== null && <Markdown text={report} />
        )}
      </div>
    </section>
  );
}
