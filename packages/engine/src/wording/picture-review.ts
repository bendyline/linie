import type { Corpus, ScanProgress, Snapshot } from '@bendyline/linie';
import { REMARK_KIND_LABELS } from '@bendyline/linie';
import type { ContentStore, ResultKey, SnapshotFile } from '@bendyline/linie-store';
import {
  PICTURE_KINDS,
  PICTURE_QUESTION,
  type PictureAnswer,
  askAboutPicture,
} from '../ai/pictures.ts';
import { strategyFor } from '../ai/strategy.ts';
import { placeOf } from '../analyzers/file-kind.ts';
import { hideSecrets } from '../analyzers/secrets.ts';
import { contentRequest } from '../content.ts';
import type { Pictures } from '../pictures.ts';
import { REDRAW_REVISION } from '../pictures/redraw.ts';
import { type ReviewOptions, askInLanes, changedPaths } from '../review.ts';
import { type FileRemark, type WordingAnalysis, checkText } from './analyze.ts';
import { identityId, leftOut, wordingKey } from './collect.ts';
import { type Identity, hideNumbers } from './private.ts';
import { PICTURE_REVIEW, type PictureReview, PictureReviewSchema } from './reviewed.ts';

const MAX_REMARKS = 20;
const MAX_LINE = 200;
const MAX_WHY = 300;
/** Shorter ones would be hidden in the middle of other words. */
const MIN_SECRET = 4;

interface Job {
  file: Pick<SnapshotFile, 'path' | 'hash'>;
  key: ResultKey;
  failedBefore: boolean;
}

/**
 * The pictures that a model has not looked at yet. Only those of a folder: strangers supply the ones
 * of packages, websites and pull requests, and can supply those of a release (decision 0020).
 */
export function planPictureReview(
  store: ContentStore,
  corpus: Corpus,
  snapshot: Snapshot,
  identity: Identity,
  { model, seesPictures = false }: Pick<ReviewOptions, 'model' | 'seesPictures'>,
): { jobs: Job[]; total: number } {
  const { source } = corpus;
  if (source.kind !== 'folder') return { jobs: [], total: 0 };
  const changed = changedPaths(store, snapshot);
  const seen = new Set<string>();
  const jobs: (Job & { rank: number })[] = [];
  for (const file of store.listFiles(snapshot.root)) {
    if (file.kind !== 'file' || seen.has(file.hash) || leftOut(source, file.path)) continue;
    const known = store.getResult(wordingKey(file, identity)) as WordingAnalysis | undefined;
    if (known?.status !== 'picture') continue;
    seen.add(file.hash);
    const key = {
      subject: file.hash,
      analyzer: PICTURE_REVIEW,
      version: `${PICTURE_QUESTION}-${REDRAW_REVISION}`,
      // The text in a picture is checked for the user's name, and is not kept.
      settings: `${model} ${identityId(identity)}`,
    };
    const earlier = PictureReviewSchema.safeParse(store.getResult(key)).data;
    const isOpen = !earlier || earlier.status === 'failed' || (isBlind(earlier) && seesPictures);
    if (!isOpen) continue;
    const isFailed = earlier?.status === 'failed';
    jobs.push({
      file: { path: file.path, hash: file.hash },
      key,
      failedBefore: isFailed,
      rank:
        (changed.has(file.path) ? 0 : 10) +
        (placeOf(file.path) === 'test' ? 1 : 0) +
        (isFailed ? 100 : 0),
    });
  }
  jobs.sort((a, b) => a.rank - b.rank || (a.file.path < b.file.path ? -1 : 1));
  return { jobs, total: seen.size };
}

const isBlind = (review: PictureReview) => review.status === 'skipped' && review.why === 'no-model';

/** Have a model on this computer look at pictures, and save what it says about each. */
export async function reviewPictures(
  store: ContentStore,
  corpus: Corpus,
  snapshot: Snapshot,
  identity: Identity,
  review: ReviewOptions & { deadline: number },
  options: {
    pictures: Pictures;
    signal?: AbortSignal | undefined;
    onProgress?: ((progress: ScanProgress) => void) | undefined;
  },
): Promise<void> {
  const { ai, model, seed, seesPictures = false, strategy = strategyFor(model) } = review;
  const { jobs, total } = planPictureReview(store, corpus, snapshot, identity, review);
  if (!seesPictures) {
    const value: PictureReview = { status: 'skipped', why: 'no-model' };
    store.putResults(jobs.map(({ key }) => ({ key, value })));
    return;
  }
  if (jobs.length === 0) return;
  let done = total - jobs.length;
  const report = () => options.onProgress?.({ stage: 'reviewing-pictures', done, total });
  const save = (job: Job, value: PictureReview) => {
    store.putResults([{ key: job.key, value }]);
    done += 1;
    report();
  };
  report();
  await askInLanes(jobs, {
    lanes: ai.parallel,
    deadline: review.deadline,
    signal: options.signal,
    work: async (job, signal) => {
      const drawn = await options.pictures.redraw(contentRequest(store, corpus, job.file), signal);
      // It changed since the snapshot. The next scan sees the new content.
      if (!drawn) return;
      if (drawn.status === 'skipped') {
        save(job, drawn);
        return;
      }
      const answer = await askAboutPicture({ ai, model, seed, strategy, signal }, drawn.png);
      save(
        job,
        typeof answer === 'string'
          ? { status: 'failed', reason: answer }
          : { status: 'looked-at', model, remarks: remarksFrom(answer, identity) },
      );
    },
    onFailed: (job, reason) => save(job, { status: 'failed', reason }),
  });
}

/**
 * What to say about a picture. A model read the text in it, so nothing here can be compared with
 * the file. The text goes through the fixed checks, and what they do not remark on is not kept.
 */
export function remarksFrom(answer: PictureAnswer, identity: Identity): FileRemark[] {
  // Hidden wherever the model repeats it.
  const secrets = answer.remarks
    .filter(({ kind, what }) => kind === 'secret' && what.trim().length >= MIN_SECRET)
    .map(({ what }) => what.trim());
  const hide = (text: string) =>
    hideNumbers(
      hideSecrets(
        secrets.reduce(
          (rest, secret) => rest.replaceAll(secret, `(${secret.length} characters hidden)`),
          text,
        ),
      ),
    );
  const clean = (text: string, limit: number) => {
    const line = hide(text.replace(/[\p{Cc}\s]+/gu, ' ').trim());
    return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
  };
  const remarks: FileRemark[] = [];
  const add = (term: string | null, quote: string, why: string) => {
    if (!quote || remarks.length >= MAX_REMARKS) return;
    if (remarks.some((other) => other.quote === quote && other.term === term)) return;
    remarks.push({ kind: 'picture', term, quote, why, line: 1, part: 'text' });
  };

  const text = answer.text.map((line) => line.replace(/[\p{Cc}\s]+/gu, ' ').slice(0, 500));
  const checked = checkText(text.join('\n'), 'prose', identity).remarks;
  // Said once: a fixed check can name the word, which can then be OK in the whole project.
  const named = new Set(checked.flatMap(({ term }) => (term ? [term.toLowerCase()] : [])));

  for (const { kind, what, why } of answer.remarks) {
    if (kind !== 'secret' && named.has(what.trim().toLowerCase())) continue;
    const quote = kind === 'secret' ? `${clean(answer.shows, 120)}: ${clean(what, 80)}` : what;
    add(null, clean(quote, MAX_LINE), clean(`${PICTURE_KINDS[kind]}. ${why}`, MAX_WHY));
  }
  for (const line of text) {
    if (hideSecrets(line) !== line) {
      add(null, clean(line, MAX_LINE), 'What looks like a password or key can be read in it');
    }
  }
  for (const { kind, term, quote, why } of checked) {
    // A picture has no lines to tell apart, so a word counts once in it.
    if (term && remarks.some((other) => other.term === term)) continue;
    const about = why ? `${REMARK_KIND_LABELS[kind]}. ${why}` : REMARK_KIND_LABELS[kind];
    add(term, clean(quote, MAX_LINE), `Text in the picture: ${about}`);
  }
  return remarks;
}
