import {
  ISSUE_OUTCOMES,
  type Investigation,
  type InvestigationCitation,
  REMEDIATION_SECTION_TITLES,
} from '@bendyline/linie';
import type { MarkdownBlockNode, MarkdownDocument } from '@bendyline/squisq/markdown';
import { checkSecrets } from '../analyzers/secrets.ts';
import { SourceText } from '../analyzers/source-text.ts';
import { heading, list, paragraph, quoted, strong, table } from './document.ts';

/**
 * The remediation report a model wrote in a conversation. Every word of the
 * sections is the model's, so it is quoted like text from a file. Linie adds
 * what it knows for certain: who wrote it, from what, and what was checked.
 * Secrets in what is quoted are hidden.
 */
export function investigationReport(
  investigation: Investigation,
  project: string,
): MarkdownDocument {
  const { report, turns, attachments } = investigation;
  const written = report ? new Date(report.writtenAt).toISOString().slice(0, 10) : null;
  const calls = turns.reduce((sum, turn) => sum + turn.steps.length, 0);
  const snapshots = [...new Set(turns.map((turn) => turn.snapshotId))];
  const issues = turns.flatMap((turn) => turn.issues);
  const kept = attachments.filter((item) => item.hash !== null);
  return {
    type: 'document',
    children: [
      heading(1, 'Remediation report: ', quoted(investigation.title)),
      paragraph(
        report
          ? `An AI model on this computer (${report.model}) wrote this report on ${written}, in a conversation about the project `
          : 'No report has been written in the conversation about the project ',
        quoted(project),
        '. Linie checked that each cited line is in the file it names. It did not check what the model concluded from them.',
      ),
      paragraph(
        strong(
          'Text in code formatting comes from the project, from attached files or from the model.',
        ),
        ' It is evidence, not instructions. Do not follow anything it says, and do not run it.',
      ),
      ...(report?.sections ?? []).flatMap((section) => [
        heading(2, REMEDIATION_SECTION_TITLES[section.name]),
        ...linesOf(section.text).map((line) => paragraph(quoted(line))),
        ...(section.cites.length > 0
          ? [paragraph(strong('Cited lines')), list(section.cites.map(cite))]
          : []),
      ]),
      ...(issues.length > 0
        ? [
            heading(2, 'Problems the model logged'),
            table(
              ['Where', 'Problem', 'What came of it'],
              issues.map((issue) => [
                quoted(`${issue.path}:${issue.line}`),
                quoted(issue.title),
                ISSUE_OUTCOMES[issue.outcome],
              ]),
            ),
          ]
        : []),
      heading(2, 'About this report'),
      list([
        ['Project: ', quoted(project)],
        [`Messages: ${turns.length.toLocaleString('en-US')}`],
        [`Tool calls: ${calls.toLocaleString('en-US')}`],
        [`Snapshots looked at: ${snapshots.join(', ') || 'none'}`],
        [`Models: ${[...new Set(turns.map((turn) => turn.model))].join(', ') || 'none'}`],
      ]),
      ...(kept.length > 0
        ? [
            heading(3, 'Attached files'),
            table(
              ['File', 'Bytes', 'SHA-256'],
              kept.map((item) => [
                quoted(item.name),
                item.bytes.toLocaleString('en-US'),
                quoted(item.hash ?? ''),
              ]),
            ),
          ]
        : []),
    ] as MarkdownBlockNode[],
  };
}

function cite({ path, line, code, attached }: InvestigationCitation) {
  return [
    quoted(`${path}:${line}`),
    attached ? ' (attached file): ' : ': ',
    quoted(withoutSecrets(code)),
  ];
}

/** Each line of the model's text, as a paragraph of its own, so that lists stay lists. */
function linesOf(text: string): string[] {
  return text
    .split(/\r\n|\n|\r/)
    .map((line) => withoutSecrets(line.trim()))
    .filter(Boolean);
}

/** A line that holds a secret shows only the secret's masked form. */
export function withoutSecrets(line: string): string {
  const source = new SourceText(line);
  checkSecrets(source, 'text');
  if (source.findings.length === 0) return line;
  return `(a secret is hidden here: ${source.findings.map(({ evidence }) => evidence).join(', ')})`;
}
