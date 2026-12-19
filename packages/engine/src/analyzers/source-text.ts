import type { Confidence, FileFinding, Severity } from '@bendyline/linie';

/** The fixed part of a finding. The rest comes from where it matched. */
export interface Rule {
  id: string;
  severity: Severity;
  confidence: Confidence;
  title: string;
  detail: string;
  cwe: string | null;
}

/** Matches of one rule kept for one file. Past this, more of the same adds nothing. */
const MAX_PER_RULE = 25;
const MAX_EVIDENCE = 200;

/** A file's text, and the findings collected from it. */
export class SourceText {
  readonly text: string;
  readonly findings: FileFinding[] = [];
  readonly #lineStarts: number[] = [0];
  readonly #perRule = new Map<string, number>();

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
    this.findings.push({
      rule: id,
      severity,
      confidence,
      title,
      detail,
      cwe,
      line,
      evidence: trimmed.length > MAX_EVIDENCE ? `${trimmed.slice(0, MAX_EVIDENCE)}…` : trimmed,
    });
    return true;
  }

  /** Report `rule` for every match of a global pattern. */
  reportMatches(rule: Rule, pattern: RegExp): void {
    for (const match of this.text.matchAll(pattern)) {
      if (!this.report(rule, match.index)) return;
    }
  }

  /** The line at an offset, or the part near the match when the line is long. */
  #around(offset: number): string {
    const start = this.text.lastIndexOf('\n', offset - 1) + 1;
    const newline = this.text.indexOf('\n', offset);
    const end = newline === -1 ? this.text.length : newline;
    if (end - start <= MAX_EVIDENCE) return this.text.slice(start, end);
    return this.text.slice(Math.max(start, offset - 40), Math.min(end, offset + MAX_EVIDENCE));
  }
}
