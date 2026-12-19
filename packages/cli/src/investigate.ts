import { createInterface } from 'node:readline/promises';
import {
  type Attachment,
  ISSUE_OUTCOMES,
  type InvestigationEvent,
  type InvestigationSummary,
  type InvestigationTurn,
  LinieError,
  REMEDIATION_SECTION_TITLES,
  printable,
} from '@bendyline/linie';
import type { InvestigationReportFormat } from '@bendyline/linie-engine/report';

/** What `linie investigate` prints, apart from the model's answer. */

const WARNINGS: Record<Attachment['warnings'][number], string> = {
  'holds-secrets': 'it holds what looks like a secret',
  'addresses-reviewer':
    'it has text that speaks to an AI reviewer, which the model is told to ignore',
};

export function attachmentLines(attached: readonly Attachment[]): string[] {
  return attached.map((item) => {
    const name = printable(item.name);
    if (item.refused) return `Did not attach ${name}: ${printable(item.refused)}`;
    const lines =
      item.lines === null
        ? ''
        : ` (${item.lines.toLocaleString('en-US')} ${item.lines === 1 ? 'line' : 'lines'})`;
    const warnings = item.warnings.map((warning) => `; ${WARNINGS[warning]}`).join('');
    return `Attached ${name}${lines}${warnings}`;
  });
}

export function investigationLine(item: InvestigationSummary): string {
  const when = new Date(item.updatedAt).toISOString().slice(0, 16).replace('T', ' ');
  const turns = `${item.turns} ${item.turns === 1 ? 'message' : 'messages'}`;
  return `${item.id}  ${when}  ${turns}  ${printable(item.title)}`;
}

/** What came of a turn, after its answer. */
export function turnEndLines(turn: InvestigationTurn): string[] {
  const lines: string[] = [];
  if (turn.status === 'stopped') lines.push('Stopped. What was said is kept.');
  if (turn.status === 'error') lines.push(`It could not answer: ${printable(turn.error ?? '')}`);
  if (turn.status === 'done' && !turn.answer.trim()) {
    lines.push(
      turn.finish === 'tool_limit'
        ? 'It used all its tool calls without answering. Ask it to answer with what it found.'
        : 'It gave no answer.',
    );
  }
  if (turn.finish === 'length') lines.push('The answer was cut off at its length limit.');
  for (const issue of turn.issues) {
    const where = printable(`${issue.path}:${issue.line}`);
    const finding = issue.fingerprint ? ` (finding ${issue.fingerprint})` : '';
    lines.push(
      `Logged ${issue.severity}: ${printable(issue.title)} at ${where}. ${ISSUE_OUTCOMES[issue.outcome]}${finding}`,
    );
  }
  if (turn.sections.length > 0) {
    const names = turn.sections.map((name) => `“${REMEDIATION_SECTION_TITLES[name]}”`).join(', ');
    lines.push(`Wrote ${names} in the report. Save it with --report <file>`);
  }
  return lines;
}

/** Shows the answer and the tool calls as they happen. Everything the model wrote is made printable. */
export function streamer(write: (text: string) => void) {
  let atStart = true;
  const out = (text: string) => {
    if (!text) return;
    write(text);
    atStart = text.endsWith('\n');
  };
  return {
    show(event: InvestigationEvent): void {
      if (event.type === 'text') out(event.text.split('\n').map(printable).join('\n'));
      if (event.type === 'step' && event.step.state !== 'done') {
        // A step is shown when it starts, and again only if it fails, with why.
        const { state, error } = event.step;
        const known =
          state === 'running' ? '' : error ? ` (failed: ${printable(error)})` : ' (failed)';
        if (!atStart) out('\n');
        out(`  · ${printable(event.step.summary)}${known}\n`);
      }
    },
    /** Ends the answer's last line. */
    end(): void {
      if (!atStart) out('\n');
    },
  };
}

const FORMATS: Record<string, InvestigationReportFormat> = {
  md: 'md',
  markdown: 'md',
  html: 'html',
  htm: 'html',
  pdf: 'pdf',
  docx: 'docx',
  json: 'json',
};

export function reportFormat(file: string): InvestigationReportFormat {
  const extension = /\.([a-z]+)$/i.exec(file)?.[1]?.toLowerCase() ?? '';
  const format = FORMATS[extension];
  if (!format) throw new LinieError('Name the report with .md, .html, .pdf, .docx or .json');
  return format;
}

/** Reads what the person types, one line at a time. Null once the input ends or stops. */
export function lineReader(signal: AbortSignal | undefined) {
  let reader: ReturnType<typeof createInterface> | null = null;
  let closed = false;
  return {
    read(prompt: string): Promise<string | null> {
      if (closed || signal?.aborted) return Promise.resolve(null);
      reader ??= createInterface({ input: process.stdin, output: process.stdout });
      const open = reader;
      return new Promise((resolve) => {
        const onClose = () => {
          closed = true;
          resolve(null);
        };
        open.once('close', onClose);
        open.question(prompt, signal ? { signal } : {}).then(
          (answer) => {
            open.off('close', onClose);
            resolve(answer);
          },
          () => resolve(null),
        );
      });
    },
    close(): void {
      reader?.close();
    },
  };
}
