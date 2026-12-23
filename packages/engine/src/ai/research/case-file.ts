import { type Finding, type InvestigationAbout, isFromModel, printable } from '@bendyline/linie';
import { numberLines } from '../ask.ts';
import { type ResearchFile, type ResearchProject, linesOf } from './project.ts';
import { MAX_LINE_CHARS, bySeverity, cutLine, describeFinding } from './tools.ts';

/*
 * What a conversation about a finding or a file is told with every question:
 * the finding as Linie keeps it, the code around it, and what Linie knows of
 * its file. A small model can then start on the person's question at once,
 * where it would otherwise spend its first calls finding out what it is asked
 * about. It is made again for each question, from the project as it is now.
 */

/** One part of a case file. Whoever sends it fences `text`. */
export interface CasePart {
  /** Linie's own words. Nothing from the project or from a model goes here. */
  introduction: string;
  /** From the project or from a model, so never an instruction. Null when Linie's words say it all. */
  text: string | null;
}

/** Lines shown on each side of the one a finding points at. */
const AROUND = 15;
/** Room for the code in a case file. */
const CODE_CHARS = 3_000;
/** The line a finding points at may take more room than the lines around it. */
const TARGET_LINE_CHARS = 800;
/** Of a long line, this much is shown before the quote. */
const BEFORE_QUOTE = 120;
/** The first lines of a file that a conversation is about. */
const HEAD_LINES = 40;
const TITLE_CHARS = 200;
const DETAIL_CHARS = 800;
const QUOTE_CHARS = 300;
const PURPOSE_CHARS = 300;
/** Other open findings of the same file. */
const SAME_FILE = 8;
/** Open findings of the same rule in other files. */
const SAME_RULE = 5;
/** A model may have written the CWE, so only one that looks like a CWE goes into Linie's words. */
const CWE = /^CWE-\d{1,6}$/;

/** The case file for a conversation about a finding or a file. */
export function caseFile(
  about: InvestigationAbout,
  project: ResearchProject,
  findings: readonly Finding[],
): CasePart[] {
  return about.kind === 'finding'
    ? findingCase(about, project, findings)
    : fileCase(about.path, project);
}

function findingCase(
  about: Extract<InvestigationAbout, { kind: 'finding' }>,
  project: ResearchProject,
  findings: readonly Finding[],
): CasePart[] {
  const finding = findings.find(({ fingerprint }) => fingerprint === about.fingerprint) ?? null;
  const path = finding?.path ?? about.path;
  const file = project.files.find((candidate) => candidate.path === path) ?? null;
  const parts: CasePart[] = [
    finding
      ? { introduction: introduce(finding, project), text: describeCase(finding, project) }
      : {
          introduction:
            'The person started this conversation about a finding that the project no longer has: its code changed, or the finding was fixed. This is what was recorded about it.',
          text: [`Title: ${cut(about.title, TITLE_CHARS)}`, `Where: ${path}:${about.line}`].join(
            '\n',
          ),
        },
  ];
  if (!file) {
    parts.push({ introduction: 'Its file is no longer in the project.', text: null });
    return parts;
  }
  parts.push(codeAround(file, project, finding?.line ?? about.line, finding));
  parts.push({
    introduction: 'This is what Linie knows about its file. file_info tells more.',
    text: describeFile(file, project, finding?.fingerprint ?? about.fingerprint),
  });
  return parts;
}

function introduce(finding: Finding, project: ResearchProject): string {
  const by = isFromModel(finding)
    ? 'A model reported it, and no one has confirmed it.'
    : 'One of Linie’s fixed checks reported it.';
  const cwe =
    finding.cwe && CWE.test(finding.cwe) && project.reference?.canSearch
      ? ` To read about this kind of weakness, call search_reference with "${finding.cwe}".`
      : '';
  return `The person started this conversation about this finding. ${by}${cwe}`;
}

function describeCase(finding: Finding, project: ResearchProject): string {
  const { triage, perhapsPreventedBy: by } = finding;
  const elsewhere = project.findings
    .filter(({ rule, path }) => rule === finding.rule && path !== finding.path)
    .sort(bySeverity);
  const files = new Set(elsewhere.map(({ path }) => path)).size;
  return [
    `Title: ${cut(finding.title, TITLE_CHARS)}`,
    `Where: ${finding.path}:${finding.line}`,
    `Rule: ${finding.rule}${finding.cwe ? ` (${finding.cwe})` : ''}`,
    `Severity: ${finding.severity}, confidence: ${finding.confidence}`,
    `Place: ${finding.place}`,
    ...(triage
      ? [
          `The person dismissed it as ${triage.state === 'accepted' ? 'an accepted risk' : 'not a problem'}${triage.note ? `: ${cut(triage.note, QUOTE_CHARS)}` : ''}`,
        ]
      : []),
    `What it means: ${cut(finding.detail, DETAIL_CHARS)}`,
    // Hidden characters are what some findings are about, so they show as escapes here.
    `Quoted from the file, with hidden characters written as \\u{…}: ${cut(printable(finding.evidence), QUOTE_CHARS)}`,
    ...(by
      ? [
          `Perhaps prevented, a model thinks, by ${by.path}:${by.line}: ${cut(by.code, QUOTE_CHARS)}`,
        ]
      : []),
    elsewhere.length === 0
      ? 'Open findings of the same rule in other files: none.'
      : `Open findings of the same rule in other files: ${elsewhere.length}, in ${files} ${files === 1 ? 'file' : 'files'}, such as ${elsewhere
          .slice(0, SAME_RULE)
          .map(({ path, line }) => `${path}:${line}`)
          .join(', ')}.`,
  ].join('\n');
}

/** The lines around the one a finding points at, as many as fit. */
function codeAround(
  file: ResearchFile,
  project: ResearchProject,
  at: number,
  finding: Finding | null,
): CasePart {
  const text = file.unreadable ? null : project.read(file.path);
  if (text === null) {
    return {
      introduction: 'Linie cannot show the code of the finding as text.',
      text: file.unreadable ?? 'Its content is missing.',
    };
  }
  const lines = linesOf(text);
  if (at > lines.length) {
    return {
      introduction: `The file now has ${lines.length} lines, fewer than the ${at} it had where the finding points. It changed since the finding was made.`,
      text: null,
    };
  }
  const target = lines[at - 1] ?? '';
  const shown = new Map([[at, cutAround(target, finding?.evidence ?? null)]]);
  let size = (shown.get(at)?.length ?? 0) + 8;
  // Nearest first, a line on each side in turn, so what is shown has no gaps.
  outer: for (let distance = 1; distance <= AROUND; distance++) {
    for (const line of [at - distance, at + distance]) {
      if (line < 1 || line > lines.length) continue;
      const kept = cutLine(lines[line - 1] ?? '', MAX_LINE_CHARS);
      size += kept.length + 8;
      if (size > CODE_CHARS) break outer;
      shown.set(line, kept);
    }
  }
  const first = Math.min(...shown.keys());
  const last = Math.max(...shown.keys());
  const changed =
    finding && file.hash !== finding.file
      ? ' The file changed since the finding was made, so the code may have moved.'
      : '';
  const long =
    target.length > TARGET_LINE_CHARS
      ? ` Line ${at} has ${target.length.toLocaleString('en-US')} characters, so only a part of it is shown.`
      : '';
  const ordered = [...shown.entries()].sort(([a], [b]) => a - b).map(([, line]) => line);
  return {
    introduction: `This is the code around the finding: lines ${first} to ${last} of ${lines.length}, as the project holds it now. The finding points at line ${at}.${long}${changed} read_lines shows more.`,
    text: numberLines(ordered, first - 1),
  };
}

function fileCase(path: string, project: ResearchProject): CasePart[] {
  const file = project.files.find((candidate) => candidate.path === path);
  if (!file) {
    return [
      {
        introduction:
          'The person started this conversation about a file that the project no longer has.',
        text: `Path: ${path}`,
      },
    ];
  }
  const parts: CasePart[] = [
    {
      introduction:
        'The person started this conversation about this file. This is what Linie knows about it. file_info tells more.',
      text: describeFile(file, project, null),
    },
  ];
  const text = file.unreadable ? null : project.read(file.path);
  if (text === null) return parts;
  const lines = linesOf(text);
  const head: string[] = [];
  let size = 0;
  for (const line of lines.slice(0, HEAD_LINES)) {
    const kept = cutLine(line, MAX_LINE_CHARS);
    size += kept.length + 8;
    if (head.length > 0 && size > CODE_CHARS) break;
    head.push(kept);
  }
  const more =
    head.length < lines.length
      ? ` To read on, call read_lines with start ${head.length + 1}.`
      : ' That is all of it.';
  parts.push({
    introduction: `These are lines 1 to ${head.length} of ${lines.length} of the file, as the project holds it now.${more}`,
    text: numberLines(head),
  });
  return parts;
}

/** What Linie knows about a file, with its open findings but one. */
function describeFile(file: ResearchFile, project: ResearchProject, except: string | null): string {
  const findings = project.findings
    .filter(({ path, fingerprint }) => path === file.path && fingerprint !== except)
    .sort(bySeverity);
  const which = except === null ? 'Open findings' : 'Other open findings';
  const purpose = file.notes?.purpose;
  return [
    `Path: ${file.path}`,
    `Place: ${file.place}`,
    file.unreadable
      ? `Not readable as text: ${file.unreadable}`
      : `Lines: ${file.lines ?? 'not counted yet'}`,
    ...(file.document ? [file.document] : []),
    `Can: ${file.capabilities.length > 0 ? file.capabilities.join(', ') : 'nothing that Linie looks for'}`,
    purpose
      ? `What it does, said a model that read only this file: ${cut(purpose, PURPOSE_CHARS)}`
      : 'No model has reviewed it alone yet.',
    findings.length === 0 ? `${which}: none.` : `${which} (${findings.length}):`,
    ...findings.slice(0, SAME_FILE).map(describeFinding),
    ...(findings.length > SAME_FILE
      ? [`…and ${findings.length - SAME_FILE} more. list_findings with its path lists them all.`]
      : []),
  ].join('\n');
}

/**
 * A long line, cut to the part near the quote when it holds it. A minified
 * file can have all its code on one line, far from where a finding is.
 */
function cutAround(line: string, quote: string | null): string {
  if (line.length <= TARGET_LINE_CHARS) return line;
  const at = quote === null ? -1 : locate(line, quote);
  if (at < 0) return cutLine(line, TARGET_LINE_CHARS);
  const start = whole(line, Math.max(0, at - BEFORE_QUOTE));
  const end = whole(line, Math.min(line.length, start + TARGET_LINE_CHARS));
  const before = start > 0 ? `[${start} characters before] …` : '';
  const after = end < line.length ? `… [${line.length - end} more characters]` : '';
  return `${before}${line.slice(start, end)}${after}`;
}

/** Where a quote starts in a line. A quote may be shortened, or have a secret masked in it. */
function locate(line: string, quote: string): number {
  const plain = quote.replace(/…$/, '').trim();
  for (const length of [60, 20]) {
    const start = plain.slice(0, length);
    if (start.length < 8) break;
    const at = line.indexOf(start);
    if (at >= 0) return at;
  }
  return -1;
}

function cut(text: string, most: number): string {
  if (text.length <= most) return text;
  return `${text.slice(0, whole(text, most - 1))}…`;
}

/** An index moved back off the second half of a surrogate pair, so a cut never splits a character. */
function whole(text: string, index: number): number {
  const code = text.charCodeAt(index);
  return index > 0 && code >= 0xdc00 && code <= 0xdfff ? index - 1 : index;
}
