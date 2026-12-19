import {
  INVESTIGATION_REPORT_FORMATS,
  type Investigation,
  type InvestigationReportFormat,
  type ScanResult,
  toSarif,
} from '@bendyline/linie';
import type { MarkdownDocument } from '@bendyline/squisq/markdown';
import { handOff } from './hand-off.ts';
import { investigationReport, withoutSecrets } from './investigation-report.ts';
import { type ReportOptions, scanReport } from './scan-report.ts';

export const REPORT_FORMATS = ['md', 'html', 'pdf', 'docx', 'json', 'sarif'] as const;
/** A conversation's remediation report. SARIF has no place for one. */
export { INVESTIGATION_REPORT_FORMATS, type InvestigationReportFormat };
export type ReportFormat = (typeof REPORT_FORMATS)[number];

/** Even if something slipped through, a browser will load nothing for this page. */
const HTML_POLICY =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'\">";

/** `summary` is for people. `tasks` is for whoever fixes the findings. */
export const REPORT_TYPES = ['summary', 'tasks'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

/** Write a scan's result in one of the report formats. */
export async function exportReport(
  result: ScanResult,
  format: ReportFormat,
  options: ReportOptions & { type?: ReportType | undefined },
): Promise<string | Uint8Array> {
  if (format === 'json') return `${JSON.stringify(result, null, 2)}\n`;
  if (format === 'sarif') {
    return `${JSON.stringify(toSarif(result, options.linieVersion), null, 2)}\n`;
  }
  const { name } = result.corpus;
  return options.type === 'tasks'
    ? exportDocument(handOff(result), format, `Security tasks for ${name}`)
    : exportDocument(scanReport(result, options), format, `Security scan of ${name}`);
}

/** Write the remediation report of a conversation about a project. */
export async function exportInvestigationReport(
  investigation: Investigation,
  project: string,
  format: InvestigationReportFormat,
): Promise<string | Uint8Array> {
  if (format === 'json') {
    const { id, title, report, attachments } = investigation;
    const files = attachments.flatMap(({ name, hash, bytes }) =>
      hash ? [{ name, hash, bytes }] : [],
    );
    const sections = report?.sections.map((section) => ({
      ...section,
      text: section.text.split('\n').map(withoutSecrets).join('\n'),
      cites: section.cites.map((cite) => ({ ...cite, code: withoutSecrets(cite.code) })),
    }));
    const data = {
      investigation: id,
      project,
      title,
      report: report && { ...report, sections },
      attachments: files,
    };
    return `${JSON.stringify(data, null, 2)}\n`;
  }
  return exportDocument(
    investigationReport(investigation, project),
    format,
    `Remediation report: ${investigation.title}`,
  );
}

async function exportDocument(
  document: MarkdownDocument,
  format: 'md' | 'html' | 'pdf' | 'docx',
  title: string,
): Promise<string | Uint8Array> {
  // Squisq takes a moment to load, so only exports that need it pay for it.
  switch (format) {
    case 'md': {
      const { stringifyMarkdown } = await import('@bendyline/squisq/markdown');
      return stringifyMarkdown(document);
    }
    case 'html': {
      const { markdownDocToPlainHtml } = await import('@bendyline/squisq-formats/html');
      const html = markdownDocToPlainHtml(document, { title, externalResources: 'deny' });
      return html.replace(/<head>/i, (head) => `${head}\n${HTML_POLICY}`);
    }
    case 'pdf': {
      const { markdownDocToPdf } = await import('@bendyline/squisq-formats/pdf');
      return new Uint8Array(await markdownDocToPdf(document, { title }));
    }
    case 'docx': {
      const { markdownDocToDocx } = await import('@bendyline/squisq-formats/docx');
      return new Uint8Array(await markdownDocToDocx(document, { title }));
    }
  }
}
