import { hash } from 'node:crypto';
import { hostname, userInfo } from 'node:os';
import {
  type Allowance,
  type Audience,
  type Corpus,
  type CorpusSource,
  type PictureReviewCoverage,
  type Remark,
  type WordingCoverage,
  type WordingReviewCoverage,
  compareRemarks,
  holdsPackages,
  isGitsOwn,
} from '@bendyline/linie';
import type { ContentStore, ResultKey, SnapshotFile } from '@bendyline/linie-store';
import { decode } from '../analyzers/analyze-content.ts';
import { placeOf } from '../analyzers/file-kind.ts';
import { hideSecrets } from '../analyzers/secrets.ts';
import { contentOf, contentRequest } from '../content.ts';
import { OTHER_SERVERS } from '../site/crawl.ts';
import type { FileRemark, WordingAnalysis } from './analyze.ts';
import { type Identity, hideNumbers } from './private.ts';
import { newestPictureReview, newestWordingReview } from './reviewed.ts';
import { familyOf } from './segments.ts';
import { WORDING_VERSION } from './version.ts';

export const WORDING = 'wording';

/** Who uses this computer, as far as text can give it away. */
export function currentUser(): Pick<Identity, 'userName' | 'computerName'> {
  return { userName: userName(), computerName: hostname().split('.')[0] || null };
}

function userName(): string | null {
  try {
    return userInfo().username || null;
  } catch {
    // Some containers run as a user without a name.
    return null;
  }
}

/** Stands for who the user is and which names they listed, without saying them. */
export function identityId({ userName, computerName, names }: Identity): string {
  return hash('sha256', JSON.stringify([userName, computerName, names])).slice(0, 12);
}

/** Where the result for a file is stored. It depends on the user as well, whose name it looks for. */
export function wordingKey(
  file: Pick<SnapshotFile, 'path' | 'hash'>,
  identity: Identity,
): ResultKey {
  return {
    subject: file.hash,
    analyzer: WORDING,
    version: WORDING_VERSION,
    settings: `${familyOf(file.path)} ${identityId(identity)}`,
  };
}

const LOCKFILE =
  /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|cargo\.lock|poetry\.lock|uv\.lock|gemfile\.lock|composer\.lock|go\.sum|podfile\.lock|packages\.lock\.json|gradle\.lockfile|flake\.lock|deno\.lock)$/i;

/** Git puts these in every new repository. A release can hold them by mistake. */
const GIT_SAMPLE = /(?:^|\/)\.git\/(?:modules\/.+\/)?hooks\/[^/]+\.sample$/;

/** Why the wording of a file is not checked, or null when it is. */
export function leftOut(source: CorpusSource, path: string): 'thirdParty' | 'generated' | null {
  if (holdsPackages(source)) return 'thirdParty';
  // Everything else on a website is what visitors get.
  if (source.kind === 'website') {
    return path.startsWith(`${OTHER_SERVERS}/`) ? 'thirdParty' : null;
  }
  // Nobody else gets to see it.
  if (isGitsOwn(source, path)) return 'generated';
  const place = placeOf(path);
  if (place === 'vendored' || GIT_SAMPLE.test(path)) return 'thirdParty';
  if (LOCKFILE.test(path)) return 'generated';
  // In a release, the built files are the product.
  return place === 'generated' && source.kind !== 'release' ? 'generated' : null;
}

type Checked = Extract<WordingAnalysis, { status: 'checked' }>;

/** Whether somebody wrote a file as it is, or it is what others get. Else a tool made it. */
export function isOwnText({ kind }: CorpusSource, { built }: Checked): boolean {
  return !built || kind === 'website' || kind === 'release';
}

/** Files where people put names and addresses for everyone to find. */
const PUBLIC_FILE =
  /(?:^|\/)(?:[^/]*(?:licen[sc]es?|notices?|third[-_]?party|copying|copyright)[^/]*(?:\/|$)|(?:authors|contributors|maintainers|codeowners|security|support|code_of_conduct|funding)(?:\.\w+)?$|package\.json$|[^/]+\.(?:gemspec|nuspec|podspec)$|(?:cargo|pyproject)\.toml$|composer\.json$)/i;

const LANGUAGES =
  'af ar bg bn ca cs da de el es et fa fi fr gl he hi hr hu id is it ja ka ko lt lv mk ms nb nl nn no pl pt ro ru sk sl sq sr sv sw ta th tr uk ur vi zh';
/**
 * Translations. Many harmless words of other languages are swear words in English. A scanned project
 * chooses its paths, so each part of one must match in one way only.
 */
const NOT_ENGLISH = new RegExp(
  `(?:^|/)(?:_?locales?|i18n|l10n|lang|languages?|translations?|messages)/(?:[^/]+/)*(?:[^/]+[._-])?(?:${LANGUAGES.replaceAll(' ', '|')})(?:[-_][a-z]{2,4})?(?:/|\\.[a-z]+$)`,
  'i',
);
const TRANSLATIONS = /(?:^|\/)(?:_?locales?|i18n|l10n|translations?)\//i;
/** Whether a file holds a translation, which Linie cannot check: it only knows English words. */
export function isTranslation(path: string): boolean {
  return NOT_ENGLISH.test(path);
}

/** Whether a model may read a file, of those that the check counts as someone's own text. */
export function isForModel(path: string, { built }: Checked): boolean {
  // Even on a website, nobody wrote a bundle the way it is.
  return !isTranslation(path) && (!built || familyOf(path) === 'markup');
}

/** Settings of tools, and instructions for agents. */
const FOR_DEVELOPERS = /(?:^|\/)(?:\.[^/]+\/|agents\.md$|claude\.md$|gemini\.md$)/i;

/** Who gets to see a text, judged by its file and by what part of it the text is. */
function audienceOf(source: CorpusSource, path: string, { part }: FileRemark): Audience {
  if (source.kind === 'website') return part === 'comment' ? 'readers' : 'users';
  if (placeOf(path) === 'test') return 'tests';
  if (FOR_DEVELOPERS.test(path)) return 'developers';
  if (part === 'text' || part === 'message') return 'users';
  if (part === 'string' && TRANSLATIONS.test(path)) return 'users';
  if (part === 'prose' || source.kind === 'release' || PUBLIC_FILE.test(path)) return 'readers';
  return 'developers';
}

/** Whether a remark says anything for a file at this path. */
function matters(path: string, { kind }: FileRemark, audience: Audience): boolean {
  if (kind === 'contact' || kind === 'people') return !PUBLIC_FILE.test(path);
  if (kind === 'placeholder') return audience === 'users' || audience === 'readers';
  if (kind === 'strong' || kind === 'mild') return !isTranslation(path);
  return true;
}

export interface CollectedWording {
  /** Most serious first. */
  remarks: Remark[];
  coverage: WordingCoverage;
  review: WordingReviewCoverage | null;
  pictureReview: PictureReviewCoverage | null;
  publicContacts: number;
  more: number;
}

/** Combine the stored results for every file under a root. Nothing is marked as allowed yet. */
export function collectWording(
  store: ContentStore,
  source: CorpusSource,
  root: string,
  identity: Identity,
): CollectedWording {
  const coverage: WordingCoverage = {
    files: 0,
    checked: 0,
    thirdParty: 0,
    generated: 0,
    pictures: 0,
    notText: 0,
    tooLarge: 0,
    failed: 0,
    pending: 0,
  };
  const review: WordingReviewCoverage = {
    files: 0,
    read: 0,
    inPart: 0,
    heldBack: 0,
    failed: 0,
    setAside: 0,
    models: [],
  };
  const pictureReview: PictureReviewCoverage = {
    pictures: 0,
    lookedAt: 0,
    small: 0,
    tooLarge: 0,
    unreadable: 0,
    noModel: 0,
    failed: 0,
    pending: 0,
    models: [],
  };
  const remarks: Remark[] = [];
  let publicContacts = 0;
  let more = 0;
  for (const file of store.listFiles(root)) {
    if (file.kind !== 'file') continue;
    coverage.files += 1;
    const reason = leftOut(source, file.path);
    if (reason) {
      coverage[reason] += 1;
      continue;
    }
    const result = store.getResult(wordingKey(file, identity)) as WordingAnalysis | undefined;
    if (!result) coverage.pending += 1;
    else if (result.status === 'too-large') coverage.tooLarge += 1;
    else if (result.status === 'picture') {
      coverage.pictures += 1;
      const seen = lookedAt(store, file.hash, pictureReview);
      remarks.push(...place(source, file, result.remarks, seen));
    } else if (result.status === 'binary') {
      coverage.notText += 1;
      if (OTHER_PICTURE.test(file.path)) {
        pictureReview.pictures += 1;
        pictureReview.unreadable += 1;
      }
    } else if (result.status === 'failed') coverage.failed += 1;
    else if (!isOwnText(source, result)) coverage.generated += 1;
    else {
      coverage.checked += 1;
      more += result.more;
      publicContacts += result.publicContacts;
      const read = isForModel(file.path, result) ? reviewed(store, file.hash, review) : [];
      remarks.push(...place(source, file, result.remarks, read));
      publicContacts += result.remarks.filter(
        ({ kind }) => kind === 'contact' && PUBLIC_FILE.test(file.path),
      ).length;
    }
  }
  const isReviewed = review.read + review.heldBack + review.failed > 0;
  return {
    remarks: remarks.sort(compareRemarks),
    coverage,
    review: isReviewed ? review : null,
    pictureReview:
      pictureReview.pictures > pictureReview.pending + pictureReview.unreadable
        ? pictureReview
        : null,
    publicContacts,
    more,
  };
}

/** What a model said about a file, which is counted here. */
function reviewed(
  store: ContentStore,
  hash: string,
  coverage: WordingReviewCoverage,
): readonly FileRemark[] {
  coverage.files += 1;
  const answer = newestWordingReview(store, hash);
  if (!answer) return [];
  if (answer.status === 'failed') coverage.failed += 1;
  if (answer.status === 'held-back') coverage.heldBack += 1;
  if (answer.status !== 'read') return [];
  coverage.read += 1;
  coverage.inPart += Number(answer.inPart);
  coverage.setAside += answer.setAside;
  if (!coverage.models.includes(answer.model)) coverage.models.push(answer.model);
  return answer.remarks;
}

/** Pictures that Linie cannot redraw for a model. */
const OTHER_PICTURE = /\.(?:webp|gif|hei[cf]|avif|jxl|bmp|tiff?|psd)$/i;

const NOT_LOOKED_AT = {
  small: 'small',
  'too-large': 'tooLarge',
  damaged: 'unreadable',
  'no-model': 'noModel',
} as const;

/** What a model said about a picture, which is counted here. */
function lookedAt(
  store: ContentStore,
  hash: string,
  coverage: PictureReviewCoverage,
): readonly FileRemark[] {
  coverage.pictures += 1;
  const answer = newestPictureReview(store, hash);
  if (!answer) coverage.pending += 1;
  else if (answer.status === 'failed') coverage.failed += 1;
  else if (answer.status === 'skipped') coverage[NOT_LOOKED_AT[answer.why]] += 1;
  if (answer?.status !== 'looked-at') return [];
  coverage.lookedAt += 1;
  if (!coverage.models.includes(answer.model)) coverage.models.push(answer.model);
  return answer.remarks;
}

function place(
  source: CorpusSource,
  { path, hash: file }: Pick<SnapshotFile, 'path' | 'hash'>,
  checked: readonly FileRemark[],
  read: readonly FileRemark[],
): Remark[] {
  // The same thing twice is one place to look at.
  const isKnown = ({ line, kind }: FileRemark) =>
    // A picture has no lines, and what its file says is not what it shows.
    kind !== 'picture' && checked.some((other) => other.line === line && other.kind === kind);
  const found = [
    ...checked.map((remark) => ({ ...remark, by: 'check' as const })),
    ...read.filter((item) => !isKnown(item)).map((remark) => ({ ...remark, by: 'model' as const })),
  ];
  const seen = new Map<string, number>();
  const placed: Remark[] = [];
  for (const remark of found) {
    const audience = audienceOf(source, path, remark);
    if (!matters(path, remark, audience)) continue;
    const { kind, by, term, quote, why, line } = remark;
    // Lines move when text above changes, so the same remark twice is told apart by order.
    const content = contentOfRemark(remark);
    const occurrence = seen.get(content) ?? 0;
    seen.set(content, occurrence + 1);
    placed.push({
      id: hash('sha256', `${path}\0${content}\0${occurrence}`).slice(0, 16),
      kind,
      by,
      term,
      quote,
      why,
      line,
      audience,
      where: { path, file },
      allowed: null,
    });
  }
  return placed;
}

function contentOfRemark({ kind, term, quote }: Pick<Remark, 'kind' | 'term' | 'quote'>): string {
  return `${kind}\0${term ?? ''}\0${quote}`;
}

/** The ids of remarks that were not there before. Text that only moved is not new. */
export function addedRemarks(before: readonly Remark[], now: readonly Remark[]): string[] {
  const left = new Map<string, number>();
  for (const remark of before) {
    const content = contentOfRemark(remark);
    left.set(content, (left.get(content) ?? 0) + 1);
  }
  return now
    .filter((remark) => {
      const content = contentOfRemark(remark);
      const count = left.get(content) ?? 0;
      left.set(content, count - 1);
      return count <= 0;
    })
    .map(({ id }) => id);
}

/**
 * The same for what a model said. It never read the files as they were before, so what is new goes
 * by whether its text was there.
 */
export function addedByModel(
  store: ContentStore,
  corpus: Corpus,
  before: string,
  now: readonly Remark[],
): string[] {
  if (now.length === 0) return [];
  const files = new Map([...store.listFiles(before)].map((file) => [file.path, file]));
  const byPath = Map.groupBy(now, ({ where }) => ('path' in where ? where.path : ''));
  return [...byPath].flatMap(([path, remarks]) => {
    const file = files.get(path);
    if (remarks.every(({ where }) => 'file' in where && where.file === file?.hash)) return [];
    const content = file && contentOf(contentRequest(store, corpus, file));
    const text = content ? hideNumbers(hideSecrets(decode(content) ?? '')) : '';
    return remarks
      .filter(({ quote }) => !text.includes(quote.replace(/^…|…$/g, '')))
      .map(({ id }) => id);
  });
}

/** Whether the text of a file says that something in it is not secure, by the last check of it. */
export function admitsProblem(store: ContentStore, fileHash: string): boolean {
  const result = store.getNewestResult(fileHash, WORDING) as WordingAnalysis | undefined;
  return result?.status === 'checked' && result.remarks.some(({ kind }) => kind === 'admission');
}

/** Mark what the user said is OK. */
export function withAllowances(
  remarks: readonly Remark[],
  allowances: readonly Allowance[],
): Remark[] {
  if (allowances.length === 0) return [...remarks];
  const keyOf = (term: string | null, text: string | null) => JSON.stringify([term, text]);
  const known = new Map(allowances.map((item) => [keyOf(item.term, item.text), item]));
  return remarks.map((remark) => {
    const { term, quote } = remark;
    const allowed =
      (term !== null && known.get(keyOf(term, null))) || known.get(keyOf(term, quote)) || null;
    return allowed ? { ...remark, allowed } : remark;
  });
}
