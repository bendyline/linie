import type { Investigation, InvestigationReportFormat, LinieHost } from '@bendyline/linie';
import { useEffect, useState } from 'react';
import { Markdown } from '../markdown.tsx';

const FORMATS: readonly [InvestigationReportFormat, string][] = [
  ['html', 'Web page'],
  ['pdf', 'PDF'],
  ['docx', 'Word'],
  ['md', 'Markdown'],
  ['json', 'JSON'],
];

export interface ReportPanelProps {
  host: LinieHost;
  investigation: Investigation | null;
  attempt(work: () => Promise<unknown>): Promise<void>;
  /** Fill in the composer, to ask for the report. */
  onAsk(prompt: string): void;
}

/** The remediation report the model wrote, as it will be saved. */
export function ReportPanel({ host, investigation, attempt, onAsk }: ReportPanelProps) {
  const [report, setReport] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const id = investigation?.id ?? null;
  const written = investigation?.report?.writtenAt ?? null;

  useEffect(() => {
    setSaved(null);
    if (!id || written === null) return setReport(null);
    let current = true;
    void attempt(async () => {
      const text = await host.getInvestigationReport(id);
      if (current) setReport(text);
    });
    return () => {
      current = false;
    };
  }, [host, id, written, attempt]);

  if (!id || written === null) {
    return (
      <div className="linie-quiet">
        <p>
          No report yet. When you know enough, ask the model to write one: what happened, why it
          could, what it affects, and what to change.
        </p>
        <button
          type="button"
          onClick={() =>
            onAsk('Write a remediation report of what we found, with the lines it rests on.')
          }
        >
          Ask for a report
        </button>
      </div>
    );
  }
  const save = (format: InvestigationReportFormat) =>
    attempt(async () => setSaved(await host.saveInvestigationReport(id, format)));
  return (
    <>
      <p className="linie-filters">
        Save as
        {FORMATS.map(([format, name]) => (
          <button key={format} type="button" onClick={() => save(format)}>
            {name}
          </button>
        ))}
      </p>
      {saved && <output className="linie-saved">Saved to {saved}</output>}
      {report !== null && <Markdown text={report} />}
    </>
  );
}
