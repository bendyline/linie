import type {
  Corpus,
  CorpusSource,
  FileDetails,
  FileReviewDetails,
  FileReviewStatus,
  FileStatus,
  FileSummary,
  Snapshot,
} from '@bendyline/linie';
import type { ContentStore, SnapshotFile } from '@bendyline/linie-store';
import { isForReview } from './ai/priority.ts';
import { type FileAnalysis, decode } from './analyzers/analyze-content.ts';
import { fileKind, placeOf } from './analyzers/file-kind.ts';
import { contentOf, contentRequest } from './content.ts';
import type { Documents } from './documents.ts';
import { type ReviewQuestion, builtInKey, newestReview, placeIn, reviewsOf } from './findings.ts';

/** More than anyone reads, and enough to slow the app down. */
const MAX_SHOWN_CHARS = 2_000_000;

/** Every file in a snapshot, how its checks went, and whether a model answered `question` for it. */
export function listFiles(
  store: ContentStore,
  source: CorpusSource,
  snapshot: Snapshot,
  question: ReviewQuestion | null,
): FileSummary[] {
  // Files with the same content share one review.
  const reviews = new Map<string, FileReviewStatus>();
  const lookUp = (hash: string): FileReviewStatus => {
    const { newest, current } = reviewsOf(store, hash, question);
    return current?.status ?? (newest?.status === 'reviewed' ? 'outdated' : 'unread');
  };
  const reviewOf = (file: SnapshotFile, status: FileStatus): FileReviewStatus => {
    if (!CAN_BE_REVIEWED.has(status) || !isForReview(source, file.path)) return null;
    const known = reviews.get(file.hash) ?? lookUp(file.hash);
    reviews.set(file.hash, known);
    return known;
  };
  return [...store.listFiles(snapshot.root)].map((file) => {
    const status = statusOf(file, analysisOf(store, file));
    return { path: file.path, status, review: reviewOf(file, status) };
  });
}

/** A model reads only what the built-in checks could read. The others may get there. */
const CAN_BE_REVIEWED: ReadonlySet<FileStatus> = new Set(['analyzed', 'pending', 'failed']);

/**
 * Everything known about one file. The path comes from the UI, so it only
 * selects a file of the snapshot. It never goes to the disk by itself.
 */
export async function describeFile(
  store: ContentStore,
  corpus: Corpus,
  snapshot: Snapshot,
  path: string,
  documents: Documents,
): Promise<FileDetails | null> {
  const file = findFile(store, snapshot.root, path);
  if (!file) return null;
  const analysis = analysisOf(store, file);
  const document = analysis?.status === 'analyzed' ? analysis.document : undefined;
  const facts = store.fileFacts(file.hash);
  const parent = snapshot.parentId === null ? null : store.getSnapshot(snapshot.parentId);
  const before = parent && findFile(store, parent.root, path);
  return {
    path,
    hash: file.hash,
    status: statusOf(file, analysis),
    problem: analysis && 'reason' in analysis ? (analysis.reason ?? null) : null,
    kind: fileKind(path),
    place: placeIn(corpus.source)({ path, rule: '', place: placeOf(path) }).place,
    bytes: facts?.bytes ?? null,
    lines: analysis?.status === 'analyzed' ? analysis.lines : null,
    capabilities: analysis?.status === 'analyzed' ? analysis.capabilities : [],
    firstSeenAt: facts?.firstSeenAt ?? null,
    change: !parent || before?.hash === file.hash ? null : before ? 'modified' : 'added',
    review: describeReview(store, file.hash),
    unread: document ? document.unread : null,
    ...(document
      ? await readDocument(store, corpus, file, documents)
      : readText(store, corpus, file)),
  };
}

/** Find a file by walking down the recorded folders, so that only recorded names can match. */
function findFile(store: ContentStore, root: string, path: string): SnapshotFile | null {
  const names = path.split('/');
  let folder = root;
  for (const [index, name] of names.entries()) {
    const entry = store.readFolder(folder).find((item) => item.name === name);
    if (!entry) return null;
    if (index === names.length - 1) {
      return entry.kind === 'folder' ? null : { path, kind: entry.kind, hash: entry.hash };
    }
    if (entry.kind !== 'folder') return null;
    folder = entry.hash;
  }
  return null;
}

function analysisOf(store: ContentStore, file: SnapshotFile): FileAnalysis | undefined {
  if (file.kind !== 'file') return undefined;
  return store.getResult(builtInKey(file)) as FileAnalysis | undefined;
}

function statusOf(file: SnapshotFile, analysis: FileAnalysis | undefined): FileStatus {
  return file.kind === 'link' ? 'link' : (analysis?.status ?? 'pending');
}

function describeReview(store: ContentStore, hash: string): FileReviewDetails | null {
  const review = newestReview(store, hash);
  if (review?.status !== 'reviewed') return review ?? null;
  const { status, model, purpose, untrustedInput, setAside } = review;
  return {
    status,
    model,
    purpose,
    untrustedInput,
    setAside: setAside.map(({ finding, why }) => ({
      rule: finding.rule,
      title: finding.title,
      line: finding.line,
      why,
    })),
  };
}

type Shown = Pick<FileDetails, 'text' | 'textNote'>;

async function readDocument(
  store: ContentStore,
  corpus: Corpus,
  file: SnapshotFile,
  documents: Documents,
): Promise<Shown> {
  const document = await documents.read(contentRequest(store, corpus, file));
  if (!document) return { text: null, textNote: 'changed' };
  return shorten(document.text, 'document');
}

function readText(store: ContentStore, corpus: Corpus, file: SnapshotFile): Shown {
  if (file.kind === 'link') return { text: null, textNote: 'link' };
  let content: Buffer | null = null;
  try {
    content = contentOf(contentRequest(store, corpus, file));
  } catch {
    // It is gone, or cannot be read any more.
  }
  if (!content) return { text: null, textNote: 'changed' };
  const text = decode(content);
  if (text === null) return { text: null, textNote: 'binary' };
  return shorten(text, null);
}

function shorten(text: string, note: FileDetails['textNote']): Shown {
  return text.length > MAX_SHOWN_CHARS
    ? { text: text.slice(0, MAX_SHOWN_CHARS), textNote: 'shortened' }
    : { text, textNote: note };
}
