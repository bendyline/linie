import type { LinieHost, SavedReportFormat, ScanResult } from '@bendyline/linie';
import { MarkdownRenderer } from '@bendyline/squisq-react/markdown';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { useEffect, useState } from 'react';

const FORMATS: readonly [SavedReportFormat, string][] = [
  ['html', 'Web page'],
  ['pdf', 'PDF'],
  ['docx', 'Word'],
  ['md', 'Markdown'],
  ['json', 'JSON'],
  ['sarif', 'SARIF'],
];

export interface ReportTabProps {
  host: LinieHost;
  result: ScanResult;
  attempt(work: () => Promise<unknown>): Promise<void>;
}

export function ReportTab({ host, result, attempt }: ReportTabProps) {
  const [report, setReport] = useState<ReturnType<typeof parseMarkdown> | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    void attempt(async () => setReport(parseMarkdown(await host.getReport(result.corpus.id))));
  }, [host, result, attempt]);

  const save = (format: SavedReportFormat) =>
    attempt(async () => setSaved(await host.saveReport(result.corpus.id, format)));

  return (
    <section aria-label="Report">
      <p className="linie-filters">
        Save as
        {FORMATS.map(([format, name]) => (
          <button key={format} type="button" onClick={() => save(format)}>
            {name}
          </button>
        ))}
      </p>
      {saved && <output>Saved to {saved}</output>}
      {report && (
        <MarkdownRenderer
          className="linie-report"
          nodes={report.children}
          // Linie's reports contain no HTML or links. If any appear, show them as text.
          htmlPolicy="strip"
          linkSchemes={[]}
        />
      )}
    </section>
  );
}
