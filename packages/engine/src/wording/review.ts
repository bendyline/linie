import type { Corpus, FileFinding, ScanProgress, Snapshot } from '@bendyline/linie';
import { REMARK_KIND_LABELS } from '@bendyline/linie';
import type { ContentStore, ResultKey, SnapshotFile } from '@bendyline/linie-store';
import type { Asker } from '../ai/ask.ts';
import { isReviewable } from '../ai/priority.ts';
import { type Strategy, strategyFor } from '../ai/strategy.ts';
import {
  type NoticedWording,
  type WordingText,
  askAboutWording,
  findRealSecret,
  wordingQuestionVersion,
} from '../ai/wording.ts';
import { decode } from '../analyzers/analyze-content.ts';
import { fileKind, placeOf } from '../analyzers/file-kind.ts';
import { hideSecrets } from '../analyzers/secrets.ts';
import { linesAround } from '../analyzers/source-text.ts';
import { contentOf, contentRequest } from '../content.ts';
import { type ReviewOptions, askInLanes, changedPaths } from '../review.ts';
import { type FileRemark, MAX_PER_KIND, type WordingAnalysis, quoteAt } from './analyze.ts';
import { isForModel, isOwnText, leftOut, wordingKey } from './collect.ts';
import { type Identity, hideNumbers, hidePrivate } from './private.ts';
import { WORDING_REVIEW, type WordingReview } from './reviewed.ts';
import { type Part, familyOf, partFinder, readParts } from './segments.ts';
import { isAmbiguous } from './words.ts';

type Read = Extract<WordingReview, { status: 'read' }>;

/** Characters of one file that a model reads. Rows of data say little more after a while. */
const MAX_CHARS = 60_000;
const MAX_DATA_CHARS = 9_000;
/** What a model sees of a long line. */
const MAX_LINE_CHARS = 1_000;
/** Many short files in one question make a model lose count. */
const MAX_TEXTS = 10;
const MAX_HINTS = 10;
const MAX_WHY = 300;
/** Each takes a question of its own. */
const MAX_SECRETS = 5;

interface Job {
  file: Pick<SnapshotFile, 'path' | 'hash'>;
  key: ResultKey;
  known: Extract<WordingAnalysis, { status: 'checked' }>;
  failedBefore: boolean;
}

/** The files whose wording a model has not read yet, those that most people see first. */
export function planWordingReview(
  store: ContentStore,
  { source }: Corpus,
  snapshot: Snapshot,
  identity: Identity,
  { model, strategy = strategyFor(model) }: Pick<ReviewOptions, 'model' | 'strategy'>,
): { jobs: Job[]; total: number } {
  const version = wordingQuestionVersion(strategy);
  const changed = changedPaths(store, snapshot);
  const seen = new Set<string>();
  const jobs: (Job & { rank: number })[] = [];
  for (const file of store.listFiles(snapshot.root)) {
    if (file.kind !== 'file' || leftOut(source, file.path)) continue;
    const known = store.getResult(wordingKey(file, identity)) as WordingAnalysis | undefined;
    if (known?.status !== 'checked' || !isOwnText(source, known)) continue;
    if (!isForModel(file.path, known)) continue;
    const settings = `${familyOf(file.path)} ${fileKind(file.path)} ${model}`;
    if (seen.has(`${settings} ${file.hash}`)) continue;
    seen.add(`${settings} ${file.hash}`);
    const key = { subject: file.hash, analyzer: WORDING_REVIEW, version, settings };
    const earlier = store.getResult(key) as WordingReview | undefined;
    if (earlier && earlier.status !== 'failed') continue;
    jobs.push({
      file: { path: file.path, hash: file.hash },
      key,
      known,
      failedBefore: earlier !== undefined,
      rank: (changed.has(file.path) ? 0 : 10) + rankOf(file.path) + (earlier ? 100 : 0),
    });
  }
  jobs.sort((a, b) => a.rank - b.rank || (a.file.path < b.file.path ? -1 : 1));
  return { jobs, total: seen.size };
}

function rankOf(path: string): number {
  if (placeOf(path) === 'test') return 3;
  const family = familyOf(path);
  if (family === 'prose' || family === 'markup' || family === 'component') return 0;
  return family === 'data' || family === 'json' ? 2 : 1;
}

/** Have a model read what people wrote in files, and save what it says about each. */
export async function reviewWording(
  store: ContentStore,
  corpus: Corpus,
  snapshot: Snapshot,
  identity: Identity,
  review: ReviewOptions & { deadline: number },
  options: {
    signal?: AbortSignal | undefined;
    onProgress?: ((progress: ScanProgress) => void) | undefined;
  },
): Promise<void> {
  const { ai, model, seed, redact, strategy = strategyFor(model) } = review;
  const { jobs, total } = planWordingReview(store, corpus, snapshot, identity, review);
  if (jobs.length === 0) return;
  let done = total - jobs.length;
  const report = () => options.onProgress?.({ stage: 'reviewing-wording', done, total });
  const save = (job: Job, value: WordingReview) => {
    store.putResults([{ key: job.key, value }]);
    done += 1;
    report();
  };
  // Lines stay where they are, so what the model says still fits the file.
  const hide = redact && ((text: string) => hidePrivate(redact(text), identity));
  const { partChars } = strategy.review;

  /** Files that share a question, or one that needs several. */
  function* batches(): Generator<Open[]> {
    let batch: Open[] = [];
    let size = 0;
    for (const job of jobs) {
      // The checks know that this one lists real people. Nobody else has to see it.
      if (hide && job.known.remarks.some(({ kind }) => kind === 'people')) {
        save(job, { status: 'held-back', model });
        continue;
      }
      const text = read(store, corpus, job);
      // It changed since the snapshot. The next scan sees the new content.
      if (text === null) continue;
      const open = openFile(job, text, hide, partChars);
      const chars = open.parts.reduce((sum, part) => sum + sizeOf(part.lines), 0);
      if (open.parts.length === 0) {
        save(job, { ...NOTHING, model });
        continue;
      }
      // One that failed before must not spoil the answer about others again.
      const isAlone = open.parts.length > 1 || job.failedBefore;
      if (batch.length > 0 && (isAlone || size + chars > partChars || batch.length >= MAX_TEXTS)) {
        yield batch;
        batch = [];
        size = 0;
      }
      if (isAlone) {
        yield [open];
        continue;
      }
      batch.push(open);
      size += chars;
    }
    if (batch.length > 0) yield batch;
  }

  report();
  await askInLanes(batches(), {
    lanes: ai.parallel,
    deadline: review.deadline,
    signal: options.signal,
    work: async (files, signal) => {
      const asker: Asker = { ai, model, seed, strategy, signal };
      const results = await readFiles(asker, files);
      for (const [index, { job }] of files.entries()) save(job, results[index] as WordingReview);
    },
    onFailed: (files, reason) => {
      for (const { job } of files) save(job, { status: 'failed', reason });
    },
  });
}

const NOTHING: Omit<Read, 'model'> = {
  status: 'read',
  inPart: false,
  remarks: [],
  secrets: [],
  setAside: 0,
};

/** A file while a model reads it. */
interface Open {
  job: Job;
  /** As it is, and not as the model sees it. */
  text: string;
  /** What fits in one question each. */
  parts: WordingText[];
  inPart: boolean;
}

function read(store: ContentStore, corpus: Corpus, { file }: Job): string | null {
  try {
    const content = contentOf(contentRequest(store, corpus, file));
    return content && decode(content);
  } catch {
    return null;
  }
}

type Lines = WordingText['lines'];
const sizeOf = (lines: Lines) => lines.reduce((sum, { text }) => sum + text.length + 6, 0);
const LINE_BREAK = /\r\n|\n|\r/;

function openFile(
  job: Job,
  text: string,
  hide: ((text: string) => string) | undefined,
  partChars: number,
): Open {
  const { path } = job.file;
  const shown = (hide?.(text) ?? text).split(LINE_BREAK);
  const wanted = linesToRead(text, path);
  const all = shown.flatMap((line, index) => {
    if (!line.trim() || (wanted && !wanted.has(index + 1))) return [];
    return [{ number: index + 1, text: line.slice(0, MAX_LINE_CHARS) }];
  });
  const isData = ['data', 'json'].includes(familyOf(path));
  const lines = sample(all, isData ? MAX_DATA_CHARS : MAX_CHARS);
  const hints = hintsFor(job.known.remarks, lines);
  const parts = split(lines, partChars).map((part) => {
    const numbers = new Set(part.map(({ number }) => number));
    return {
      // It can hold a name too.
      path: hide?.(path) ?? path,
      lines: part,
      hints: hints.filter(({ line }) => numbers.has(line)).slice(0, MAX_HINTS),
    };
  });
  const isCut = all.some(({ number }) => (shown[number - 1]?.length ?? 0) > MAX_LINE_CHARS);
  return { job, text, parts, inPart: lines.length < all.length || isCut };
}

const WRITTEN: ReadonlySet<Part> = new Set(['comment', 'message', 'text', 'prose', 'data']);

/**
 * The lines of a program on which somebody wrote words. The security review reads its code. Null
 * for any other file, which is read as a whole.
 */
function linesToRead(text: string, path: string): Set<number> | null {
  if (!isReviewable(fileKind(path))) return null;
  const starts = lineStarts(text);
  const numbers = new Set<number>();
  let line = 1;
  for (const { part, start, end } of readParts(text, familyOf(path))) {
    while ((starts[line] ?? Number.POSITIVE_INFINITY) <= start) line += 1;
    if (!WRITTEN.has(part)) continue;
    for (let at = line; (starts[at - 1] ?? Number.POSITIVE_INFINITY) < end; at += 1) {
      numbers.add(at);
    }
  }
  return numbers;
}

/** The start, the middle and the end, when all of it is too much. */
function sample(lines: Lines, maxChars: number): Lines {
  if (sizeOf(lines) <= maxChars) return lines;
  const third = maxChars / 3;
  const take = (from: Lines) => {
    let size = 0;
    const end = from.findIndex(({ text }) => {
      size += text.length + 6;
      return size > third;
    });
    return end === -1 ? from : from.slice(0, Math.max(1, end));
  };
  const last = take(lines.toReversed()).toReversed();
  const chosen = new Set([...take(lines), ...take(lines.slice(lines.length / 2)), ...last]);
  return lines.filter((line) => chosen.has(line));
}

function split(lines: Lines, partChars: number): Lines[] {
  const parts: Lines[number][][] = [];
  let size = Number.POSITIVE_INFINITY;
  for (const line of lines) {
    const chars = line.text.length + 6;
    if (size + chars > partChars) {
      parts.push([]);
      size = 0;
    }
    parts.at(-1)?.push(line);
    size += chars;
  }
  return parts;
}

/** What the fixed checks know. It names no word or person, as the model may be on another computer. */
function hintsFor(known: readonly FileRemark[], lines: Lines): WordingText['hints'] {
  const listed = known.map(({ line, kind }) => ({
    line,
    about: `already listed as ${REMARK_KIND_LABELS[kind].toLowerCase()}`,
  }));
  const ambiguous = lines
    .filter(({ text }) => text.match(/\p{L}+/gu)?.some(isAmbiguous))
    .map(({ number }) => ({
      line: number,
      about: 'has a word that is ordinary in most texts and hurtful in some',
    }));
  return [...listed, ...ambiguous];
}

/** Ask about files that share a question, or go through the parts of one. */
async function readFiles(asker: Asker, files: readonly Open[]): Promise<WordingReview[]> {
  const results = files.map(
    ({ inPart }): Read => ({
      ...NOTHING,
      model: asker.model,
      inPart,
      remarks: [],
      secrets: [],
    }),
  );
  const [first] = files;
  // Either one part of each file, or every part of one file.
  const questions = files.length === 1 ? (first?.parts ?? []).map((part) => [part]) : null;
  for (const texts of questions ?? [files.flatMap(({ parts }) => parts)]) {
    const answer = await askAboutWording(asker, texts);
    if (typeof answer === 'string') return files.map(() => ({ status: 'failed', reason: answer }));
    const of = (text: number) => (questions ? 0 : text);
    for (const text of answer.misquoted) (results[of(text)] as Read).setAside += 1;
    for (const [text, noticed] of Map.groupBy(answer.noticed, (item) => item.text)) {
      const file = files[of(text)] as Open;
      await add(asker, results[of(text)] as Read, file, texts[text] as WordingText, noticed);
    }
  }
  return results;
}

/** Add what a model noticed in a part of a file. Secrets go first, so that nothing repeats one. */
async function add(
  asker: Asker,
  result: Read,
  { text: whole, job }: Open,
  shown: WordingText,
  noticed: readonly NoticedWording[],
): Promise<void> {
  const secrets: string[] = [];
  const lineStart = lineStarts(whole);
  const claimed = new Set(noticed.filter(({ kind }) => kind === 'secret').map(({ line }) => line));
  for (const line of claimed) {
    const isRoom = result.secrets.length < MAX_SECRETS;
    const secret = isRoom ? await findRealSecret(asker, shown, line) : null;
    if (secret === null) {
      result.setAside += 1;
      continue;
    }
    secrets.push(secret);
    const evidence = lineAt(whole, lineStart, line).replaceAll(secret, hiddenLength(secret));
    // No pattern knows this secret, so it has to be hidden here.
    const around = linesAround(line, (at) =>
      lineAt(whole, lineStart, at).replaceAll(secret, hiddenLength(secret)),
    );
    const shownAs = shorten(mask(evidence).trim(), 200);
    result.secrets.push({ ...EXPOSED_SECRET, line, evidence: shownAs, around });
  }
  const withoutSecrets = (text: string) =>
    mask(secrets.reduce((rest, secret) => rest.replaceAll(secret, hiddenLength(secret)), text));

  const partAt = partFinder(readParts(whole, familyOf(job.file.path)));
  for (const { kind, line, quote, why } of noticed) {
    if (kind === 'secret') continue;
    const same = result.remarks.filter((remark) => remark.kind === kind);
    if (same.some((remark) => remark.line === line) || same.length >= MAX_PER_KIND) continue;
    const from = lineStart[line - 1] ?? 0;
    const text = lineAt(whole, lineStart, line);
    // Not there when part of it was hidden from the model.
    const at = Math.max(0, text.indexOf(quote.trim()));
    result.remarks.push({
      kind,
      term: null,
      quote: withoutSecrets(quoteAt(whole, from + at, from + Math.max(at + 1, text.length))),
      why: shorten(withoutSecrets(why.trim()), MAX_WHY) || null,
      line,
      part: partAt(from + (at || text.search(/\S|$/))),
    });
  }
}

const EXPOSED_SECRET: Omit<FileFinding, 'line' | 'evidence'> = {
  rule: 'ai/exposed-secret',
  severity: 'medium',
  confidence: 'medium',
  title: 'A line that seems to hold a real password or key',
  detail:
    'A model read it that way, and thought so again when it was asked to check. Anyone who can read this file can use it. If it is real, change it where it is used. Deleting it here is not enough if it was ever committed or published.',
  cwe: 'CWE-798',
};

const hiddenLength = (secret: string) => `(${secret.length} characters hidden)`;
const mask = (text: string) => hideNumbers(hideSecrets(text));
const shorten = (text: string, limit: number) =>
  text.length > limit ? `${text.slice(0, limit - 1)}…` : text;

function lineStarts(text: string): number[] {
  return [0, ...[...text.matchAll(/\r\n|\n|\r/g)].map(({ 0: end, index }) => index + end.length)];
}

function lineAt(text: string, starts: readonly number[], line: number): string {
  return text.slice(starts[line - 1] ?? text.length, starts[line]).replace(/[\r\n]+$/, '');
}
