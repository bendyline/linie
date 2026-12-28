import { hash } from 'node:crypto';
import {
  type Assessment,
  type CorpusSource,
  type Coverage,
  type FileFinding,
  FileFindingSchema,
  type FileStage,
  type Finding,
  type FindingChanges,
  PACKAGE_VERDICTS,
  PLACES,
  type PackageHealth,
  type Preventer,
  type ReviewCoverage,
  type ScanResult,
  type Snapshot,
  type StageCounts,
  type Triage,
  holdsPackages,
  isFromModel,
  noStages,
  severityRank,
} from '@bendyline/linie';
import type { ContentStore, SnapshotFile } from '@bendyline/linie-store';
import { z } from 'zod';
import { type FileReview, FileReviewSchema } from './ai/file-review.ts';
import { isForReview, isReviewable } from './ai/priority.ts';
import type { FileAnalysis } from './analyzers/analyze-content.ts';
import { fileKind, placeOf } from './analyzers/file-kind.ts';
import type { FoundInPlace } from './analyzers/git-places.ts';
import { ABOUT_WHOLE_FILE, neighbours } from './analyzers/source-text.ts';
import { BUILT_IN_VERSION } from './analyzers/version.ts';
import { latestAssessment } from './assessment.ts';
import { placesIn } from './git/places.ts';
import { keptLines, linesOf } from './kept-lines.ts';
import { notesOf } from './notes.ts';
import { readRecord } from './npm/record.ts';
import { packageOf, stageOfPackage } from './npm/stage.ts';
import { latestRecheck } from './recheck.ts';
import {
  ScannerTally,
  anyScannerResult,
  scannerFindings,
  scannerResult,
} from './scanners/results.ts';
import type { Scanner } from './scanners/scanner.ts';
import { OTHER_SERVERS } from './site/crawl.ts';
import { leftOut } from './wording/collect.ts';
import { WORDING_REVIEW, newestWordingReview } from './wording/reviewed.ts';

export const BUILT_IN = 'built-in';
export const FILE_REVIEW = 'ai-file-review';
/** The analyzer of the findings that an assessment adds. */
export const ASSESSMENT = 'ai-assessment';
/** The analyzer of the findings that a model logged in a conversation, after a second look. */
export const INVESTIGATION = 'ai-investigation';
const INVESTIGATION_VERSION = '1';

/**
 * Where the findings of conversations about some content are kept. They are
 * kept by the content, so they stay while it is unchanged, whichever
 * conversation found them and whether or not it is still there.
 */
export function investigationKey(hash: string) {
  return { subject: hash, analyzer: INVESTIGATION, version: INVESTIGATION_VERSION, settings: '' };
}

const InvestigationFindingsSchema = z.object({ findings: z.array(FileFindingSchema) });

/** What conversations found in some content. */
export function investigationFindings(store: ContentStore, hash: string): FileFinding[] {
  return (
    InvestigationFindingsSchema.safeParse(store.getResult(investigationKey(hash))).data?.findings ??
    []
  );
}

/** Add what a conversation found to its content. What is there already stays. */
export function addInvestigationFindings(
  store: ContentStore,
  found: readonly (FileFinding & { path: string; file: string })[],
): void {
  const results = [...Map.groupBy(found, ({ file }) => file)].map(([hash, group]) => {
    const kept = investigationFindings(store, hash);
    const keyOf = ({ rule, line, evidence }: FileFinding) => JSON.stringify([rule, line, evidence]);
    const known = new Set(kept.map(keyOf));
    for (const { file: _file, path: _path, ...finding } of group) {
      const parsed = FileFindingSchema.parse(finding);
      if (known.has(keyOf(parsed))) continue;
      known.add(keyOf(parsed));
      kept.push(parsed);
    }
    return { key: investigationKey(hash), value: { findings: kept } };
  });
  store.putResults(results);
}

/** Where the built-in checks' result for a file is stored. */
export function builtInKey(file: Pick<SnapshotFile, 'path' | 'hash'>) {
  return {
    subject: file.hash,
    analyzer: BUILT_IN,
    version: BUILT_IN_VERSION,
    settings: fileKind(file.path),
  };
}

/**
 * Combine the stored results for every file in a snapshot. `scanners` are those the user added. Only
 * answers to `question` count as read. What others found stays until the file is read again.
 */
export function collectFindings(
  store: ContentStore,
  source: CorpusSource,
  snapshot: Snapshot,
  scanners: readonly Scanner[],
  question: ReviewQuestion | null,
): Pick<
  ScanResult,
  'findings' | 'coverage' | 'scanners' | 'review' | 'packages' | 'assessment' | 'askedForHidden'
> {
  const triage = store.listTriage(snapshot.corpusId);
  let findings: Finding[] = [];
  const coverage: Coverage = {
    files: 0,
    analyzed: 0,
    documents: 0,
    partlyRead: 0,
    binary: 0,
    tooLarge: 0,
    failed: 0,
    pending: 0,
  };
  const review: ReviewCoverage = {
    eligible: 0,
    reviewed: 0,
    outdated: 0,
    skipped: 0,
    failed: 0,
    setAside: 0,
    models: [],
  };

  const scanned = new ScannerTally(scanners, source);
  const investigated: Finding[] = [];
  const exposed: Finding[] = [];
  const inPackages = new Map<string, StageCounts>();
  for (const file of store.listFiles(snapshot.root)) {
    if (file.kind !== 'file') continue;
    coverage.files += 1;
    const analysis = store.getResult(builtInKey(file)) as FileAnalysis | undefined;
    if (holdsPackages(source)) {
      const id = packageOf(file.path);
      const files = inPackages.get(id) ?? noStages();
      inPackages.set(id, files);
      countFile(store, file, analysis, files, question);
    }
    if (!analysis) coverage.pending += 1;
    else if (analysis.status === 'too-large') coverage.tooLarge += 1;
    else coverage[analysis.status] += 1;
    if (analysis?.status === 'analyzed' && analysis.document) {
      coverage.documents += 1;
      if (analysis.document.unread.length > 0) coverage.partlyRead += 1;
    }
    const own = placeFindings(file, BUILT_IN, analysis, triage);
    findings.push(...own);
    if (analysis?.status === 'analyzed') scanned.add(store, file);
    for (const scanner of scanners) {
      const found = scannerFindings(scannerResult(store, scanner, file));
      findings.push(...placeScanned(file, scanner, found, own, triage));
    }
    investigated.push(...placeInvestigated(store, file, triage));
    exposed.push(...placeExposed(store, source, file, triage));

    if (analysis?.status !== 'analyzed' || !isForReview(source, file.path)) continue;
    review.eligible += 1;
    const { newest: answer, current } = reviewsOf(store, file.hash, question);
    if (current) review[current.status] += 1;
    else if (answer?.status === 'reviewed') review.outdated += 1;
    if (answer?.status !== 'reviewed') continue;
    review.setAside += answer.setAside.length;
    if (!review.models.includes(answer.model)) review.models.push(answer.model);
    findings.push(...placeFindings(file, FILE_REVIEW, answer, triage));
  }
  findings = withPreventers(store, snapshot, findings);
  findings.push(...exposed.filter((finding) => !isKnownSecret(finding, findings)));
  const assessment = latestAssessment(store, snapshot);
  if (assessment)
    findings.push(...assessmentFindings(store, assessment, snapshot, findings, triage));
  findings.push(...notFoundIn(findings, investigated));
  const packages = holdsPackages(source) ? packagesIn(store, snapshot.root) : null;
  findings.push(...notedFindings(store, source, snapshot.root, triage));
  findings.push(...(placeFindingsOfGit(store, snapshot.root, triage) ?? []));
  for (const item of packages ?? []) findings.push(...packageFindings(store, item, triage));
  const shown = findings.filter((finding) => concerns(source, finding)).map(placeIn(source));
  const used = review.reviewed + review.outdated + review.skipped + review.failed > 0;
  return {
    findings: shown.sort(worstFirst),
    coverage,
    scanners: scanned.coverage(store, snapshot.root),
    review: used ? review : null,
    assessment,
    packages: packages && packageHealth(store, packages, shown, snapshot, inPackages),
    askedForHidden:
      source.kind === 'website' ? (notesOf(store, snapshot.root)?.askedForHidden ?? false) : null,
  };
}

/** Count one file of a package at the stage where it is. */
function countFile(
  store: ContentStore,
  file: SnapshotFile,
  analysis: FileAnalysis | undefined,
  files: StageCounts,
  question: ReviewQuestion | null,
): void {
  if (analysis?.status === 'analyzed' && isReviewable(fileKind(file.path))) {
    const { current } = reviewsOf(store, file.hash, question);
    files[current?.status === 'reviewed' ? 'reviewed' : 'unread'] += 1;
    return;
  }
  files[analysis?.status ?? 'pending'] += 1;
}

/** How far Linie is with a package it once downloaded, whatever project that was for. */
export function stageOfTree(
  store: ContentStore,
  tree: string,
  question: ReviewQuestion | null,
): FileStage {
  const files = noStages();
  for (const file of store.listFiles(tree)) {
    if (file.kind !== 'file') continue;
    const analysis = store.getResult(builtInKey(file)) as FileAnalysis | undefined;
    countFile(store, file, analysis, files, question);
  }
  return stageOfPackage(files);
}

/** Which findings arrived or left with the code that changed between two snapshots. */
export function compareFindings(
  store: ContentStore,
  source: CorpusSource,
  from: Snapshot,
  to: Snapshot,
  scanners: readonly Scanner[],
): FindingChanges {
  const triage = store.listTriage(to.corpusId);
  const changes: FindingChanges = {
    ...{ sinceSnapshot: from.id, added: [], resolved: [], unsettled: [] },
  };
  for (const change of store.diff(from.root, to.root)) {
    const before = {
      path: change.type === 'renamed' ? change.previousPath : change.path,
      hash: change.type === 'modified' ? change.previousHash : change.hash,
    };
    // What a scanner finds is only new if it also saw the file as it was before.
    const compared = scanners.filter(
      (scanner) => change.type === 'added' || anyScannerResult(store, scanner, before),
    );
    const old =
      change.type === 'added' ? [] : fileFindings(store, source, before, triage, compared);
    const now =
      change.type === 'removed' ? [] : fileFindings(store, source, change, triage, compared);
    const { added, gone } = compareFile(store, old, now, before.hash, change.hash);
    changes.added.push(...added.map(({ fingerprint }) => fingerprint));
    for (const finding of gone) {
      const isSettled =
        change.type === 'removed' ||
        hasLooked(store, finding.analyzer, change, to, scanners, 'any version');
      changes[isSettled ? 'resolved' : 'unsettled'].push(finding);
    }
  }
  const places = [from, to].map(({ root }) => placeFindingsOfGit(store, root, triage));
  // What git finds elsewhere is only new if Linie looked there before.
  const canCompare = places.every((found) => found !== null);
  const noted = [from, to].map(({ root }, at) => [
    ...notedFindings(store, source, root, triage),
    ...((canCompare && places[at]) || []),
  ]);
  const [had = new Set(), has = new Set()] = noted.map(
    (list) => new Set(list.map((item) => item.fingerprint)),
  );
  const [before = [], after = []] = noted;
  for (const { fingerprint } of after) if (!had.has(fingerprint)) changes.added.push(fingerprint);
  changes.resolved.push(...before.filter((item) => !has.has(item.fingerprint)));
  if (holdsPackages(source)) {
    const [before, after] = [packagesIn(store, from.root), packagesIn(store, to.root)];
    const ids = (list: readonly PackageTree[]) => new Set(list.map((item) => item.id));
    for (const item of after.filter(({ id }) => !ids(before).has(id))) {
      for (const { fingerprint } of packageFindings(store, item, triage)) {
        changes.added.push(fingerprint);
      }
    }
    for (const item of before.filter(({ id }) => !ids(after).has(id))) {
      changes.resolved.push(...packageFindings(store, item, triage));
    }
  }
  for (const list of ['resolved', 'unsettled'] as const) {
    changes[list] = changes[list]
      .filter((finding) => concerns(source, finding))
      .map(placeIn(source))
      .sort(worstFirst);
  }
  return changes;
}

/** Half of the lines around a finding. */
const LINES_THAT_MOVE_ALONG = 3;

/**
 * What a change of a file adds to its findings, and takes away. That one reads like another says
 * little: a harmless call can go while the same call comes in elsewhere, where it is a hole. So a
 * finding was there before only when it is exactly as it was, when the change left its line in
 * place, or when it moved together with the code around it.
 */
function compareFile(
  store: ContentStore,
  old: readonly Finding[],
  now: readonly Finding[],
  before: string,
  after: string,
): { added: Finding[]; gone: Finding[] } {
  const without = (list: readonly Finding[], others: readonly Finding[]) => {
    const known = new Set(others.map(({ fingerprint }) => fingerprint));
    return list.filter(({ fingerprint }) => !known.has(fingerprint));
  };
  const [added, gone] = [without(now, old), without(old, now)];
  const goneAlike = Map.groupBy(gone, withoutPath);
  const same = new Set<Finding>();
  let lines: ChangedLines | null | undefined;
  for (const [key, news] of Map.groupBy(added, withoutPath)) {
    const olds = goneAlike.get(key);
    // The line of some rules stays as it is while what they are about becomes something else.
    const isOther = before !== after && ABOUT_WHOLE_FILE.has((news[0] as Finding).rule);
    if (!olds || isOther) continue;
    if (lines === undefined) lines = linesOfChange(store, before, after);
    if (lines) {
      for (const wasAt of [lines.isKept, lines.hasMoved]) {
        for (const item of news) {
          if (same.has(item)) continue;
          const was = olds.find((other) => !same.has(other) && wasAt(other.line, item.line));
          if (was) same.add(item).add(was);
        }
      }
    } else {
      // With one more than before, nothing tells which it is. So all of them have to be looked at.
      if (news.length <= olds.length) for (const item of news) same.add(item);
      for (const item of olds.slice(0, news.length)) same.add(item);
    }
  }
  const isUnpaired = (finding: Finding) => !same.has(finding);
  return { added: added.filter(isUnpaired), gone: gone.filter(isUnpaired) };
}

type IsSameLine = (was: number | null, is: number | null) => boolean;

interface ChangedLines {
  isKept: IsSameLine;
  hasMoved: IsSameLine;
}

/**
 * What became of the lines of a file, or null when Linie has only one of the two contents. It keeps
 * both for a comparison in a repository. Of a folder, only the present one is on disk.
 */
function linesOfChange(store: ContentStore, before: string, after: string): ChangedLines | null {
  const [old, now] = [before, after].map((hash) => linesOf(store.getContent(hash)));
  if (!old || !now) return null;
  const kept = keptLines(old, now);
  return {
    isKept: (was, is) => was !== null && is !== null && kept.get(is) === was,
    // Its place in the file is another, so what is next to it has to be the same, and half of the rest.
    hasMoved: (was, is) => {
      if (was === null || is === null) return false;
      const others = neighbours(was, (at) => old[at - 1]);
      const alike = neighbours(is, (at) => now[at - 1]).map((side, index) => {
        const end = side.findIndex((line, at) => line !== others[index]?.[at]);
        return end === -1 ? side.length : end;
      });
      const [above = 0, below = 0] = alike;
      return above > 0 && below > 0 && above + below >= LINES_THAT_MOVE_ALONG;
    },
  };
}

/** These work out what they find each time, from what Linie keeps about a corpus as a whole. */
export const ALWAYS_LOOKING = new Set(['npm', 'release', 'website']);

/**
 * Whether what once found something has also looked at a file as it is now. If not, that it finds
 * nothing there says nothing. The findings of a corpus come from `this version` of the checks only,
 * so after an update they are all missing until the next scan. A comparison takes `any version`.
 */
export function hasLooked(
  store: ContentStore,
  analyzer: string,
  file: { path: string; hash: string },
  snapshot: Snapshot,
  scanners: readonly Scanner[],
  by: 'this version' | 'any version',
): boolean {
  const isAny = by === 'any version';
  const isChecked = () => {
    const key = builtInKey(file);
    const checks = store.getResult(key) ?? (isAny ? store.getLatestResult(key) : undefined);
    return (checks as FileAnalysis | undefined)?.status === 'analyzed';
  };
  switch (analyzer) {
    case BUILT_IN:
      return isChecked();
    case FILE_REVIEW:
      // What a model said counts only for a file that the checks could read.
      return (isAny || isChecked()) && newestReview(store, file.hash)?.status === 'reviewed';
    case ASSESSMENT:
      return latestAssessment(store, snapshot)?.root === snapshot.root;
    case INVESTIGATION:
      // A person asked, and nobody asks again.
      return false;
    case WORDING_REVIEW:
      return newestWordingReview(store, file.hash)?.status === 'read';
    default: {
      const scanner = scanners.find(({ id }) => id === analyzer);
      if (!scanner) return ALWAYS_LOOKING.has(analyzer);
      const result = isAny ? anyScannerResult : scannerResult;
      return result(store, scanner, file)?.status === 'analyzed';
    }
  }
}

/** The last review of some content by any model. One in an outdated shape counts as none. */
export function newestReview(store: ContentStore, hash: string): FileReview | undefined {
  return FileReviewSchema.safeParse(store.getNewestResult(hash, FILE_REVIEW)).data;
}

/** Which model is asked about files now, and the version of what Linie asks it. */
export interface ReviewQuestion {
  model: string;
  version: string;
}

/**
 * The last review of some content by any model, and the one that answers the question as it is now.
 * Without a question, nobody chose a model, so the last one counts.
 */
export function reviewsOf(
  store: ContentStore,
  hash: string,
  question: ReviewQuestion | null,
): { newest: FileReview | undefined; current: FileReview | undefined } {
  const results = store.listResults(hash, FILE_REVIEW);
  const newest = FileReviewSchema.safeParse(results[0]?.value).data;
  if (!question) return { newest, current: newest };
  // The settings are the kind of file and the model. Copies of a file can be of different kinds.
  const answer = results.find(
    ({ version, settings }) =>
      version === question.version && settings.slice(settings.indexOf(' ') + 1) === question.model,
  );
  return { newest, current: FileReviewSchema.safeParse(answer?.value).data };
}

/** Everything found in one file, by whichever version of the checks looked at it last. */
export function fileFindings(
  store: ContentStore,
  source: CorpusSource,
  file: { path: string; hash: string },
  triage: ReadonlyMap<string, Triage>,
  scanners: readonly Scanner[],
): Finding[] {
  const key = builtInKey(file);
  // Old content may be gone from disk, so a result from older checks has to do.
  const checks = (store.getResult(key) ?? store.getLatestResult(key)) as FileAnalysis | undefined;
  const review = newestReview(store, file.hash);
  const own = placeFindings(file, BUILT_IN, checks, triage);
  const findings = [
    ...own,
    ...scanners.flatMap((scanner) => {
      const found = scannerFindings(anyScannerResult(store, scanner, file));
      return placeScanned(file, scanner, found, own, triage);
    }),
    ...placeFindings(file, FILE_REVIEW, review, triage),
    ...placeInvestigated(store, file, triage),
  ];
  const exposed = placeExposed(store, source, file, triage);
  return [...findings, ...exposed.filter((finding) => !isKnownSecret(finding, findings))];
}

/**
 * What a scanner of others found in a file. Linie's own checks know some of the same things, and a
 * decision about one of theirs should not have to be made twice. So theirs stand, unless the
 * scanner takes it more seriously.
 */
function placeScanned(
  file: { path: string; hash: string },
  scanner: Scanner,
  findings: readonly FileFinding[],
  own: readonly Finding[],
  triage: ReadonlyMap<string, Triage>,
): Finding[] {
  if (findings.length === 0) return [];
  return placeFindings(file, scanner.id, { status: 'analyzed', findings }, triage).filter(
    (finding) =>
      !own.some(
        (other) =>
          other.line === finding.line &&
          severityRank(other.severity) >= severityRank(finding.severity) &&
          scanner.isSame(finding, other),
      ),
  );
}

/** Passwords and keys that a model noticed while it read the wording of a file. */
function placeExposed(
  store: ContentStore,
  source: CorpusSource,
  file: { path: string; hash: string },
  triage: ReadonlyMap<string, Triage>,
): Finding[] {
  if (leftOut(source, file.path)) return [];
  const review = newestWordingReview(store, file.hash);
  if (review?.status !== 'read' || review.secrets.length === 0) return [];
  return placeFindings(
    file,
    WORDING_REVIEW,
    { status: 'reviewed', findings: review.secrets },
    triage,
  );
}

/** Whether another check says of the same line that it holds a secret. */
function isKnownSecret({ path, line }: Finding, others: readonly Finding[]): boolean {
  return others.some(
    (other) =>
      other.path === path &&
      other.line === line &&
      (other.rule.startsWith('secret/') || other.rule === 'ai/hardcoded-secret'),
  );
}

function placeInvestigated(
  store: ContentStore,
  file: { path: string; hash: string },
  triage: ReadonlyMap<string, Triage>,
): Finding[] {
  const findings = investigationFindings(store, file.hash);
  if (findings.length === 0) return [];
  return placeFindings(file, INVESTIGATION, { status: 'reviewed', findings }, triage);
}

/** Findings that no other check found first, at the same line and by the same rule. */
function notFoundIn(others: readonly Finding[], findings: readonly Finding[]): Finding[] {
  return findings.filter(
    (finding) =>
      !others.some(
        ({ path, line, rule }) =>
          path === finding.path && line === finding.line && rule === finding.rule,
      ),
  );
}

/** Give a file's findings their path, fingerprint and the user's decisions. */
function placeFindings(
  { path, hash: file }: { path: string; hash: string },
  analyzer: string,
  result: { status: string; findings?: readonly FileFinding[] } | undefined,
  triage: ReadonlyMap<string, Triage>,
): Finding[] {
  if (!result?.findings) return [];
  // Not the line number, because lines move when code above them changes.
  const contentOf = ({ rule, evidence, around }: FileFinding) =>
    [rule, evidence, ...(around === undefined ? [] : [around])].join('\0');
  const alike = Map.groupBy(result.findings, contentOf);
  const seen = new Map<string, number>();
  return result.findings.map(({ around, ...finding }) => {
    const content = contentOf({ around, ...finding });
    const occurrence = seen.get(content) ?? 0;
    seen.set(content, occurrence + 1);
    // Only their order tells these apart. When one goes, nobody knows which, so all get new names.
    // A decision about one would move to another otherwise, and hide it.
    const amount = alike.get(content)?.length ?? 1;
    const which = amount === 1 ? '0' : `${occurrence}/${amount}`;
    const fingerprint = hash('sha256', `${path}\0${content}\0${which}`).slice(0, 16);
    return {
      ...finding,
      fingerprint,
      analyzer,
      path,
      file,
      place: placeOf(path),
      perhapsPreventedBy: null,
      triage: triage.get(fingerprint) ?? null,
    };
  });
}

/**
 * Notes on a model's own findings which line may prevent them, as long as both files are the same
 * as when it looked. Nothing leaves the list, and what the built-in checks found gets no such note.
 */
function withPreventers(store: ContentStore, snapshot: Snapshot, findings: Finding[]): Finding[] {
  const noted = latestRecheck(store, snapshot);
  if (noted.length === 0) return findings;
  const files = new Map([...store.listFiles(snapshot.root)].map(({ path, hash }) => [path, hash]));
  const keyOf = ({ path, line, rule, title }: Pick<Finding, 'path' | 'line' | 'rule' | 'title'>) =>
    JSON.stringify([path, line, rule, title]);
  const current = noted.filter((note) =>
    [note, note.by].every(({ path, file }) => files.get(path) === file),
  );
  const preventers = new Map(
    current.map((note): [string, Preventer] => {
      const { file: _, ...by } = note.by;
      return [keyOf(note), by];
    }),
  );
  return findings.map((finding) => {
    const by = isFromModel(finding) && preventers.get(keyOf(finding));
    return by ? { ...finding, perhapsPreventedBy: by } : finding;
  });
}

/** What an assessment found, as long as the file it found it in is still the same. */
function assessmentFindings(
  store: ContentStore,
  assessment: Assessment,
  snapshot: Snapshot,
  others: readonly Finding[],
  triage: ReadonlyMap<string, Triage>,
): Finding[] {
  if (assessment.findings.length === 0) return [];
  const files = new Map([...store.listFiles(snapshot.root)].map(({ path, hash }) => [path, hash]));
  const current = assessment.findings.filter(({ path, file }) => files.get(path) === file);
  const placed = [...Map.groupBy(current, (finding) => finding.path)].flatMap(([path, group]) => {
    const findings = group.map(({ path: _path, file: _file, ...finding }) => finding);
    const file = { path, hash: files.get(path) as string };
    return placeFindings(file, ASSESSMENT, { status: 'reviewed', findings }, triage);
  });
  // The review of the single file may have found it first.
  return notFoundIn(others, placed);
}

/** What getting a release or a website showed, such as files that should not be there. */
function notedFindings(
  store: ContentStore,
  source: CorpusSource,
  root: string,
  triage: ReadonlyMap<string, Triage>,
): Finding[] {
  const { kind } = source;
  if (kind !== 'release' && kind !== 'website') return [];
  const found = notesOf(store, root)?.findings ?? [];
  return [...Map.groupBy(found, (item) => item.path)].flatMap(([path, items]) => {
    const findings = items.map((item) => item.finding);
    return placeFindings({ path, hash: root }, kind, { status: 'reviewed', findings }, triage);
  });
}

/** What git reads and runs from places that one file alone does not show. Null when never checked. */
function placeFindingsOfGit(
  store: ContentStore,
  root: string,
  triage: ReadonlyMap<string, Triage>,
): Finding[] | null {
  const found = placesIn(store, root);
  if (!found) return null;
  return [...Map.groupBy(found, (item) => item.path)].flatMap(([path, items]) => {
    const file = { path, hash: (items[0] as FoundInPlace).file };
    const findings = items.map((item) => item.finding);
    return placeFindings(file, BUILT_IN, { status: 'analyzed', findings }, triage);
  });
}

interface PackageTree {
  /** `name@version`, which is also its folder in the snapshot. */
  id: string;
  tree: string;
}

/** The packages in a corpus that holds packages. */
export function packagesIn(store: ContentStore, root: string): PackageTree[] {
  return store.readFolder(root).flatMap(({ name, hash }) =>
    // A scope is a folder of its own.
    name.startsWith('@') && !name.includes('@', 1)
      ? store.readFolder(hash).map((entry) => ({ id: `${name}/${entry.name}`, tree: entry.hash }))
      : [{ id: name, tree: hash }],
  );
}

/** Findings about a package as a whole. They are shown at its package.json. */
function packageFindings(
  store: ContentStore,
  { id, tree }: PackageTree,
  triage: ReadonlyMap<string, Triage>,
): Finding[] {
  const record = readRecord(store, id, tree);
  if (!record) return [];
  const { registry, advisories, packing, comparison } = record;
  const findings = [...advisories, ...registry, ...packing, ...comparison];
  const file = { path: `${id}/package.json`, hash: tree };
  return placeFindings(file, 'npm', { status: 'reviewed', findings }, triage);
}

/**
 * Whether a finding matters for this kind of corpus. Code you install can
 * attack you; its weak spots and its own project settings are its authors'
 * concern, and would bury what matters to you.
 */
function concerns(source: CorpusSource, { rule, path }: Finding): boolean {
  if (!holdsPackages(source)) return true;
  if (/^(?:weakness|suppression|dependency|workflow|secret)\//.test(rule)) return false;
  // Only a package's own manifest runs scripts, not ones in its folders.
  return !rule.startsWith('autorun/') || /^(?:@[^/]+\/)?[^/]+\/[^/]+$/.test(path);
}

/**
 * In a package, built files are the product. Only its tests are beside the
 * point. On a website, visitors can reach everything, and code from another
 * server can do as much as the site's own. Only its weak spots are up to others.
 */
export function placeIn(source: CorpusSource) {
  type Placed = Pick<Finding, 'path' | 'rule' | 'place'>;
  const isProduct = (finding: Placed) =>
    source.kind === 'website' || (holdsPackages(source) && finding.place !== 'test');
  const isOthersWeakness = ({ path, rule }: Placed) =>
    source.kind === 'website' &&
    path.startsWith(`${OTHER_SERVERS}/`) &&
    rule.startsWith('weakness/');
  return <Item extends Placed>(finding: Item): Item =>
    isProduct(finding)
      ? { ...finding, place: isOthersWeakness(finding) ? 'vendored' : 'source' }
      : finding;
}

function packageHealth(
  store: ContentStore,
  packages: readonly PackageTree[],
  findings: readonly Finding[],
  snapshot: Snapshot,
  inPackages: ReadonlyMap<string, StageCounts>,
): PackageHealth[] {
  const missing = new Map(
    snapshot.omissions
      .filter((omission) => omission.reason === 'not-downloaded')
      .map((omission) => [omission.path, omission.detail ?? 'It could not be downloaded']),
  );
  const open = findings.filter((finding) => !finding.triage && finding.place !== 'test');
  const byPackage = Map.groupBy(open, ({ path }) => packageOf(path));
  return packages
    .map(({ id, tree }): PackageHealth => {
      const own = [...(byPackage.get(id) ?? [])].sort(worstFirst);
      const worst = own.length > 0 ? severityRank((own[0] as Finding).severity) : -1;
      const problem = missing.get(id) ?? (readRecord(store, id, tree) ? null : 'Not checked');
      // The first one starts a scope, and an address as version can have more.
      const at = id.indexOf('@', 1);
      return {
        name: id.slice(0, at).replaceAll('%2f', '/'),
        version: id.slice(at + 1).replaceAll('%2f', '/'),
        verdict:
          worst >= severityRank('critical')
            ? 'danger'
            : worst >= severityRank('high')
              ? 'attention'
              : problem
                ? 'unknown'
                : worst >= severityRank('medium')
                  ? 'look'
                  : 'ok',
        reasons: [...new Set([...own.map(({ title }) => title), ...(problem ? [problem] : [])])],
        stage: stageOfPackage(inPackages.get(id) ?? noStages()),
      };
    })
    .sort(
      (a, b) =>
        PACKAGE_VERDICTS.indexOf(a.verdict) - PACKAGE_VERDICTS.indexOf(b.verdict) ||
        (a.name < b.name ? -1 : 1),
    );
}

function withoutPath(finding: FileFinding): string {
  return `${finding.rule}\0${finding.evidence}`;
}

const CONFIDENCE_RANK = { low: 0, medium: 1, high: 2 };

function worstFirst(a: Finding, b: Finding): number {
  return (
    PLACES.indexOf(a.place) - PLACES.indexOf(b.place) ||
    severityRank(b.severity) - severityRank(a.severity) ||
    Number(a.perhapsPreventedBy !== null) - Number(b.perhapsPreventedBy !== null) ||
    CONFIDENCE_RANK[b.confidence] - CONFIDENCE_RANK[a.confidence] ||
    (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line)
  );
}
