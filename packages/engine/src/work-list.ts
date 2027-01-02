import { hash } from 'node:crypto';
import {
  type Answer,
  type AnswerNow,
  type AnswerOutcome,
  AnswerOutcomeSchema,
  type AnsweredBefore,
  type Confidence,
  type Corpus,
  type Finding,
  type HandedOut,
  LinieError,
  type Preventer,
  type ScanResult,
  type Severity,
  type Snapshot,
  WORK_LIST_FORMAT,
  WORK_LIST_LIMITS,
  answeredBefore,
  isFromModel,
  isGitsOwn,
  printable,
  severityRank,
} from '@bendyline/linie';
import type { ContentStore, WorkListRecord } from '@bendyline/linie-store';
import { z } from 'zod';
import { hideSecrets } from './analyzers/secrets.ts';
import { ALWAYS_LOOKING, FILE_REVIEW, fileFindings, hasLooked } from './findings.ts';
import type { Scanner } from './scanners/scanner.ts';

/** The fence around the facts of a work list, and around each answer in one. */
export const LIST_FENCE = WORK_LIST_FORMAT.replace('/1', '');
export const ANSWER_FENCE = 'linie-answer';

/** Lines before and after the one that a task is about. */
const CONTEXT_LINES = 6;
const MAX_LINE_CHARS = 200;

/**
 * How to find out whether a finding is real. Whoever works on findings needs this, whether they
 * come in a work list or one at a time.
 */
export const HOW_TO_JUDGE = [
  'Read the code first, and the code that calls it. A finding can be wrong, above all one from an AI model. What it overlooks is often a check or a limit in another file.',
  'Settle whether it is real: can somebody who should not be able to do this harm get data to that line? Follow the data back until you know. Do not guess. There can be a real problem at that line although the finding explains it wrongly.',
  'The severity is a first guess. Judge for yourself who can reach the line and what they gain. A finding of low severity can be the worst of all.',
  'If code is said to be slow, to fill the memory or to overflow the stack, find out how large the input has to be, whether something on the way refuses that size, and who catches the error.',
  'If you may run the project, and nothing suggests that its code is harmful on purpose, try the claim on the function by itself. That settles more than reading. Write the input yourself, and never run what a finding quotes.',
  'You cannot see who else calls what the project offers to other programs. If only they could cause the harm, and the documentation does not say what they have to take care of, that is for a person to decide.',
] as const;

/**
 * A model says that a file talks to its reviewer, and not where, unless the strategy made it quote
 * the text. So the lines around line 1 are no help.
 */
export const isAboutWholeFile = ({ rule, evidence }: Pick<Finding, 'rule' | 'evidence'>): boolean =>
  rule === 'ai/addresses-reviewer' && evidence === '';

/** Who found it, and how carefully, as sentences. */
export function howSure({
  rule,
  analyzer,
  confidence,
  evidence,
}: Pick<Finding, 'rule' | 'analyzer' | 'confidence' | 'evidence'>): string {
  if (!isFromModel({ rule })) return 'A fixed rule matched the code.';
  const who = analyzer === FILE_REVIEW ? 'An AI model that saw only this file' : 'An AI model';
  if (rule === 'ai/addresses-reviewer') {
    return evidence === ''
      ? `${who} noticed it, and did not say which text it means. Nobody has looked again.`
      : `${who} noticed it, and quoted the text. Nobody has looked again.`;
  }
  return confidence === 'low'
    ? `${who} reported it, and is not sure that it can be reached. No person has checked.`
    : `${who} reported it, and confirmed it on a second look. No person has.`;
}

export interface CodeAround {
  firstLine: number;
  text: string;
}

/** One finding, with all that it takes to work on it. */
export interface WorkTask {
  id: string;
  severity: Severity;
  confidence: Confidence;
  title: string;
  detail: string;
  rule: string;
  cwe: string | null;
  path: string;
  line: number;
  /** In a document, the place as a person would name it. */
  where: string | null;
  foundBy: 'a fixed rule' | 'an AI model';
  howSure: string;
  /** The code that the finding is about, shortened, with secrets hidden. */
  evidence: string;
  code: CodeAround | null;
  /** Why there is no code, as a sentence, where that says something. */
  whyNoCode: string | null;
  perhapsPreventedBy: Preventer | null;
  /** Ids of other tasks in the list, about the same line or the same kind of problem in the file. */
  perhapsSameCauseAs: string[];
  /** What was said when somebody worked on it before, or on what was there then. */
  answeredBefore: AnsweredBefore | null;
}

/** Findings as separate tasks, for whoever fixes them. Linie itself never changes code. */
export interface WorkList {
  id: string;
  project: string;
  snapshot: number;
  scannedAt: number;
  writtenAt: number;
  git: { branch: string | null; commit: string | null } | null;
  tasks: WorkTask[];
  /** What it leaves out, each as a sentence. */
  leftOut: string[];
}

const FILE_CHANGED =
  'Linie cannot show the code around it: the file is not as it was when Linie scanned it, or is not there. The line may have moved.';
const NO_LINE = 'It is about the file as a whole, and not about line 1.';

const amount = (value: number, one: string, many = `${one}s`) =>
  `${value.toLocaleString('en-US')} ${value === 1 ? one : many}`;

/** Put together what there is to do about a scan. This remembers nothing. */
export async function makeWorkList(
  result: ScanResult,
  options: { now: number; codeAround(finding: Finding, lines: number): Promise<CodeAround | null> },
): Promise<{ list: WorkList; findings: Finding[] }> {
  const { corpus, snapshot, git } = result;
  /** Somebody has answered it, and the user has not decided yet. The rest comes first. */
  const isWaiting = ({ fingerprint }: Finding) => {
    const before = answeredBefore(result.answers, fingerprint);
    return before?.isAboutCodeNow === true && before.outcome !== 'fixed';
  };
  const open = result.findings.filter((finding) => !finding.triage);
  const all = open
    .filter((finding) => finding.place === 'source' && severityRank(finding.severity) >= 1)
    .sort((a, b) => Number(isWaiting(a)) - Number(isWaiting(b)));
  const findings = all.slice(0, WORK_LIST_LIMITS.tasks);

  const tasks: WorkTask[] = [];
  for (const finding of findings) {
    const { fingerprint: id, severity, confidence, title, detail, rule, cwe } = finding;
    const { path, line, where = null, evidence, perhapsPreventedBy } = finding;
    // The lines around something in git's settings can hold credentials.
    const isHidden = isGitsOwn(corpus.source, path);
    const isWhole = isAboutWholeFile(finding);
    const code = isHidden || isWhole ? null : await options.codeAround(finding, CONTEXT_LINES);
    tasks.push({
      ...{ id, severity, confidence, title, detail, rule, cwe, path, line, where },
      foundBy: isFromModel(finding) ? 'an AI model' : 'a fixed rule',
      howSure: howSure(finding),
      evidence,
      code: code && { ...code, text: code.text.split('\n').map(cut).join('\n') },
      whyNoCode: code || isHidden ? null : isWhole ? NO_LINE : FILE_CHANGED,
      perhapsPreventedBy,
      perhapsSameCauseAs: findings
        .filter((other) => other !== finding && other.path === path)
        .filter((other) => other.rule === rule || other.line === line)
        .map((other) => other.fingerprint),
      answeredBefore: answeredBefore(result.answers, id),
    });
  }

  const elsewhere = open.filter(({ place }) => place !== 'source').length;
  const minor = open.length - elsewhere - all.length;
  const packages = (result.dependencies?.packages ?? []).filter(
    ({ verdict }) => verdict === 'danger' || verdict === 'attention',
  ).length;
  const ids = findings.map(({ fingerprint }) => fingerprint);
  const id = hash('sha256', JSON.stringify([corpus.id, snapshot.root, ids])).slice(0, 16);
  return {
    findings,
    list: {
      id,
      project: corpus.name,
      snapshot: snapshot.id,
      scannedAt: snapshot.checkedAt,
      writtenAt: options.now,
      git: git && { branch: git.branch, commit: git.head },
      tasks,
      leftOut: [
        ...(result.coverage.pending > 0
          ? [
              `anything in ${amount(result.coverage.pending, 'file')} that Linie has not checked yet. Scan first for a complete list.`,
            ]
          : []),
        ...(all.length > findings.length
          ? [`${amount(all.length - findings.length, 'less serious finding')} for a next list.`]
          : []),
        ...(elsewhere > 0
          ? [`${amount(elsewhere, 'finding')} in tests, examples, third-party code or built files.`]
          : []),
        ...(minor > 0 ? [`${amount(minor, 'remark')} without any severity.`] : []),
        ...(packages > 0
          ? [
              `${amount(packages, 'package')} that it depends on and that ${packages === 1 ? 'needs' : 'need'} attention.`,
            ]
          : []),
      ],
    },
  };
}

function cut(line: string): string {
  return line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line;
}

/** One answer as somebody wrote it down, before anything is known about it. */
interface Written {
  id: string;
  outcome: string;
  note: string;
}

const JsonListSchema = z.object({
  format: z.literal(WORK_LIST_FORMAT),
  list: z.string().max(64),
  answeredBy: z.string().nullish(),
  tasks: z.array(z.unknown()).max(1000),
});
const JsonTaskSchema = z.object({
  id: z.string(),
  answer: z.object({ outcome: z.string(), note: z.string().nullish() }),
});

/** The parts of a work list that people and agents fill in. Everything else in it is ignored. */
function readWritten(text: string): { list: string; by: string; written: Written[]; bad: number } {
  if (/^\uFEFF?\s*\{/.test(text)) {
    let data: unknown;
    try {
      data = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch {
      throw new LinieError('This work list is no longer valid JSON');
    }
    const parsed = JsonListSchema.safeParse(data);
    if (!parsed.success) throw notAList();
    const tasks = parsed.data.tasks.map((task) => JsonTaskSchema.safeParse(task).data);
    const written = tasks.flatMap((task) =>
      task ? [{ id: task.id, outcome: task.answer.outcome, note: task.answer.note ?? '' }] : [],
    );
    const { list, answeredBy } = parsed.data;
    return { list, by: answeredBy ?? '', written, bad: tasks.length - written.length };
  }

  const blocks = fencedBlocks(text);
  const head = blocks.find(({ kind }) => kind === LIST_FENCE);
  const list = head && fieldsOf(head.lines).get('list');
  if (!list) throw notAList();
  const answers = blocks.filter(({ kind }) => kind === ANSWER_FENCE);
  const written = answers.flatMap(({ lines }) => {
    const fields = fieldsOf(lines);
    const id = fields.get('finding');
    return id ? [{ id, outcome: fields.get('outcome') ?? '', note: fields.get('note') ?? '' }] : [];
  });
  const by = fieldsOf(head.lines).get('answered by') ?? '';
  return { list, by, written, bad: answers.length - written.length };
}

const notAList = () =>
  new LinieError('This is not a work list from Linie, or its first block is damaged');

/**
 * Blocks of code with the names that Linie gave them. Text from scanned files cannot start one:
 * Linie never writes any at the start of a line.
 */
function fencedBlocks(text: string): { kind: string; lines: string[] }[] {
  const blocks: { kind: string; lines: string[] }[] = [];
  let open: { fence: string; kind: string; lines: string[] } | null = null;
  for (const line of text.split(/\r\n|\n|\r/)) {
    const [, fence = '', info = ''] = /^ {0,3}(`{3,}|~{3,})\s*(.*?)\s*$/.exec(line) ?? [];
    if (!open) {
      if (fence) open = { fence, kind: info, lines: [] };
    } else if (fence.startsWith(open.fence) && info === '') {
      blocks.push(open);
      open = null;
    } else {
      open.lines.push(line);
    }
  }
  return blocks;
}

/** `name: value` on lines of their own. A note comes last and takes every line that is left. */
function fieldsOf(lines: readonly string[]): Map<string, string> {
  const fields = new Map<string, string>();
  for (const [index, line] of lines.entries()) {
    const [, name, rest = ''] = /^([a-z][a-z ]*)\s*:(.*)$/i.exec(line.trim()) ?? [];
    if (!name) continue;
    const key = name.trimEnd().toLowerCase();
    const value = rest.trim();
    if (key === 'note') {
      fields.set(key, [value, ...lines.slice(index + 1)].join('\n').trim());
      break;
    }
    fields.set(key, value);
  }
  return fields;
}

const MAX_PROBLEMS = 20;
const show = (text: string) => JSON.stringify(printable(text.slice(0, 60)));

/** `Not a problem.` and `**fixed**` are clear enough. */
const plain = (outcome: string) =>
  outcome
    .toLowerCase()
    .replace(/^[^a-z]+|[^a-z]+$/g, '')
    .replace(/[\s_]+/g, '-');

/**
 * Read a work list that somebody filled in. The file is untrusted: only answers about what Linie
 * itself handed out count, and what the file says about a finding is ignored.
 */
export function readAnswers(
  text: string,
  handedOutAs: (list: string) => WorkListRecord,
): { record: WorkListRecord; answers: Answer[]; open: number; problems: string[] } {
  const { list, by, written, bad } = readWritten(text);
  const record = handedOutAs(list);
  const known = new Map(record.findings.map((finding) => [finding.fingerprint, finding]));
  const problems: string[] = [];
  const answers = new Map<string, Answer>();
  const name = hideSecrets(by.trim()).slice(0, WORK_LIST_LIMITS.byChars) || null;
  for (const { id, outcome, note } of written) {
    const finding = known.get(id);
    if (!finding) {
      problems.push(`The list was not about a finding ${show(id)}.`);
      continue;
    }
    const said = plain(outcome);
    if (said === 'open' || said === '') continue;
    const { data } = AnswerOutcomeSchema.safeParse(said);
    if (!data) {
      problems.push(`${show(outcome)}, the answer about ${id}, is none that Linie knows.`);
      continue;
    }
    if (answers.has(id)) problems.push(`${id} was answered twice. The last answer counts.`);
    answers.set(id, { outcome: data as AnswerOutcome, note: noteOf(note), by: name, finding });
  }
  if (bad > 0) problems.push(`${amount(bad, 'answer')} could not be read.`);
  return {
    record,
    answers: [...answers.values()],
    open: record.findings.length - answers.size,
    problems: [
      ...problems.slice(0, MAX_PROBLEMS),
      ...(problems.length > MAX_PROBLEMS
        ? [`${amount(problems.length - MAX_PROBLEMS, 'more problem')} of this kind.`]
        : []),
    ],
  };
}

function noteOf(text: string): string {
  const note = hideSecrets(text.trim());
  const { noteChars } = WORK_LIST_LIMITS;
  return note.length > noteChars ? `${note.slice(0, noteChars - 1)}…` : note;
}

/** What a finding of before has become, in a file that may have changed. */
interface FoundAgain {
  finding: Finding;
  /** The same problem, or another of its kind that was not there before. */
  isSame: boolean;
}

/**
 * Look for a finding among those of the same file as it is `now`. Its fingerprint is no help once
 * somebody worked there, because it comes from the code. `before` is what was found in the file as
 * it was when the finding was handed out.
 */
function findAgain(
  { fingerprint, rule, analyzer, line }: HandedOut,
  before: readonly Finding[],
  now: readonly Finding[],
): FoundAgain | null {
  const isAlike = (finding: Finding) => finding.rule === rule && finding.analyzer === analyzer;
  const old = before.filter(isAlike);
  const left = now.filter(isAlike);
  // An update of Linie can name a finding anew, but the old file still has it at the same line.
  const was =
    old.find((finding) => finding.fingerprint === fingerprint) ??
    old.find((finding) => finding.line === line);
  // These find a package or a site as a whole, and nothing is known about how it was.
  if (!was && ALWAYS_LOOKING.has(analyzer)) return null;

  // What was there before is not what became of this one. So each finding of before takes its own
  // first: what is exactly as it was, and then what reads the same with other lines around it.
  const again = new Map<Finding, Finding>();
  for (const nameOf of [(item: Finding) => item.fingerprint, (item: Finding) => item.evidence]) {
    for (const item of old) {
      if (again.has(item)) continue;
      const at = left.findIndex((other) => nameOf(other) === nameOf(item));
      if (at !== -1) again.set(item, left.splice(at, 1)[0] as Finding);
    }
  }
  const same = was && again.get(was);
  if (same) return { finding: same, isSame: true };
  const away = (finding: Finding) => Math.abs(finding.line - line);
  const [similar] = left.filter(({ triage }) => !triage).sort((a, b) => away(a) - away(b));
  return similar ? { finding: similar, isSame: false } : null;
}

/** Set answers beside what Linie knows now. */
export function withStandings<Given extends Answer>(
  store: ContentStore,
  { source }: Corpus,
  snapshot: Snapshot,
  findings: readonly Finding[],
  scanners: readonly Scanner[],
  answers: readonly Given[],
): (Given & Pick<AnswerNow, 'standing' | 'fileChanged' | 'current'>)[] {
  if (answers.length === 0) return [];
  const exact = new Map(findings.map((finding) => [finding.fingerprint, finding]));
  const files = new Map([...store.listFiles(snapshot.root)].map(({ path, hash }) => [path, hash]));
  const hashes = new Set(files.values());
  const triage = store.listTriage(snapshot.corpusId);
  const lookAgain = (finding: HandedOut): FoundAgain | null => {
    const same = exact.get(finding.fingerprint);
    if (same) return { finding: same, isSame: true };
    const { path, file } = finding;
    if (!files.has(path)) return null;
    const before = fileFindings(store, source, { path, hash: file }, triage, scanners);
    const now = findings.filter((other) => other.path === path);
    return findAgain(finding, before, now);
  };
  return answers.map((answer) => {
    const { path, file, analyzer } = answer.finding;
    const again = lookAgain(answer.finding);
    const current = again && { fingerprint: again.finding.fingerprint, line: again.finding.line };
    if (again?.isSame) {
      const standing = again.finding.triage ? 'dismissed' : 'found';
      return { ...answer, standing, fileChanged: again.finding.file !== file, current };
    }
    const now = files.get(path);
    // A file that only moved took the problem along, and it is a finding at its new place.
    const isSettled =
      now === undefined
        ? !hashes.has(file)
        : hasLooked(store, analyzer, { path, hash: now }, snapshot, scanners, 'this version');
    const fileChanged = now !== file;
    if (!isSettled) return { ...answer, standing: 'unchecked', fileChanged, current: null };
    return { ...answer, standing: current ? 'similar' : 'gone', fileChanged, current };
  });
}
