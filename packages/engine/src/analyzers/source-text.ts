import { hash } from 'node:crypto';
import type { Confidence, FileFinding, Severity } from '@bendyline/linie';
import { hideSecrets } from './secrets.ts';

/** The fixed part of a finding. The rest comes from where it matched. */
export interface Rule {
  id: string;
  severity: Severity;
  confidence: Confidence;
  title: string;
  detail: string;
  cwe: string | null;
}

/**
 * Rules that quote a line which does not show what matters, such as the command that a hook runs. So
 * any change of the file makes it another finding, which nobody has decided about.
 */
export const ABOUT_WHOLE_FILE: ReadonlySet<string> = new Set([
  'autorun/agent-hook',
  'autorun/devcontainer-host',
  'autorun/editor-task',
  'autorun/git-hook',
  'autorun/mcp-server',
  'code/obfuscated-names',
  'suppression/config-file',
]);

/** Matches of one rule kept for one file. Past this, more of the same adds nothing. */
const MAX_PER_RULE = 25;
const MAX_EVIDENCE = 200;

/** On each side. With fewer, much code looks alike. With more, each edit nearby counts as a change. */
const LINES_AROUND = 3;
/** Empty lines say nothing. Past this many of them, there is nothing around. */
const LINES_TO_LOOK_AT = 20;
const MAX_LINE_AROUND = 500;
/** No report shows all of a file that is longer. */
const MAX_TO_MASK = 64 * 1024;

/**
 * A part of a finding's fingerprint, and reports hold those. With all the rest known from a report,
 * a hash would confirm a guess at a weak password. So secrets are hidden before.
 */
function digest(text: string): string {
  return hash('sha256', text.length > MAX_TO_MASK ? text : hideSecrets(text)).slice(0, 16);
}

/** The nearest lines above and below a line that are not empty, without indentation, the nearest first. */
export function neighbours(
  line: number,
  lineOf: (line: number) => string | undefined,
): [above: string[], below: string[]] {
  const side = (step: 1 | -1) => {
    const found: string[] = [];
    for (let away = 1; away <= LINES_TO_LOOK_AT && found.length < LINES_AROUND; away++) {
      const text = lineOf(line + step * away)
        ?.slice(0, MAX_LINE_AROUND)
        .trim();
      if (text) found.push(text);
    }
    return found;
  };
  return [side(-1), side(1)];
}

/**
 * Tells a line from others that read the same, by the lines around it. Two calls with the same
 * text can be harmless in one function and a hole in the next. `lineOf` gets 1-based numbers.
 */
export function linesAround(line: number, lineOf: (line: number) => string | undefined): string {
  const [above, below] = neighbours(line, lineOf);
  return digest([...above.reverse(), '', ...below].join('\n'));
}

/** A file's text, and the findings collected from it. */
export class SourceText {
  readonly text: string;
  readonly findings: FileFinding[] = [];
  readonly #lineStarts: number[] = [0];
  readonly #perRule = new Map<string, number>();
  #whole: string | null = null;

  constructor(text: string) {
    this.text = text;
    for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) {
      this.#lineStarts.push(at + 1);
    }
  }

  get lines(): number {
    return this.#lineStarts.length;
  }

  /** The 1-based line that holds an offset. */
  lineAt(offset: number): number {
    let low = 0;
    let high = this.#lineStarts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if ((this.#lineStarts[middle] as number) <= offset) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  }

  /** How long the line that holds an offset is. */
  lineLength(offset: number): number {
    const line = this.lineAt(offset);
    const start = this.#lineStarts[line - 1] as number;
    return (this.#lineStarts[line] ?? this.text.length) - start;
  }

  /**
   * Report `rule` at an offset, quoting the line it is on unless told otherwise.
   * Returns false once this file has enough of the rule, so callers can stop looking.
   */
  report(rule: Rule, offset: number, evidence = this.#around(offset)): boolean {
    return this.reportLine(rule, this.lineAt(offset), evidence);
  }

  reportLine(rule: Rule, line: number, evidence: string): boolean {
    const seen = this.#perRule.get(rule.id) ?? 0;
    this.#perRule.set(rule.id, seen + 1);
    if (seen >= MAX_PER_RULE) return false;
    const { id, severity, confidence, title, detail, cwe } = rule;
    const trimmed = evidence.trim();
    const isAboutFile = ABOUT_WHOLE_FILE.has(id);
    if (isAboutFile) this.#whole ??= digest(this.text.replaceAll('\r\n', '\n'));
    this.findings.push({
      rule: id,
      severity,
      confidence,
      title,
      detail,
      cwe,
      line,
      evidence: trimmed.length > MAX_EVIDENCE ? `${trimmed.slice(0, MAX_EVIDENCE)}…` : trimmed,
      around: (isAboutFile && this.#whole) || linesAround(line, (at) => this.#line(at)),
    });
    return true;
  }

  /** The start of a line, which is as much as `linesAround` takes. */
  #line(line: number): string | undefined {
    const start = this.#lineStarts[line - 1];
    if (start === undefined) return undefined;
    const end = (this.#lineStarts[line] ?? this.text.length + 1) - 1;
    return this.text.slice(start, Math.min(end, start + MAX_LINE_AROUND));
  }

  /** Report `rule` for every match of a global pattern. */
  reportMatches(rule: Rule, pattern: RegExp): void {
    for (const match of this.text.matchAll(pattern)) {
      if (!this.report(rule, match.index)) return;
    }
  }

  /** The line at an offset, or the part near the match when the line is long. */
  #around(offset: number): string {
    // Searching the text for the ends of the line would take a file of one long line too long.
    const line = this.lineAt(offset);
    const start = this.#lineStarts[line - 1] as number;
    const end = (this.#lineStarts[line] ?? this.text.length + 1) - 1;
    if (end - start <= MAX_EVIDENCE) return this.text.slice(start, end);
    return this.text.slice(Math.max(start, offset - 40), Math.min(end, offset + MAX_EVIDENCE));
  }
}
