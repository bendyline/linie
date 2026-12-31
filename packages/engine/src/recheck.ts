import type { Corpus, Snapshot } from '@bendyline/linie';
import type { ContentStore } from '@bendyline/linie-store';
import { z } from 'zod';
import { type Prevented, PreventedSchema, recheckFindings, recheckVersion } from './ai/recheck.ts';
import { strategyFor } from './ai/strategy.ts';
import { type AssessCorpusOptions, gather, newestResult, rememberIn } from './assessment.ts';

const STEP = 'ai-recheck-step';
const RESULT = 'ai-recheck';
/** Where a second look keeps what it works out. */
export const RECHECK_ANALYZERS = [STEP, RESULT] as const;
/** Reading all files of a very large project to see what they import would take too long. */
const MAX_FILES = 2_000;
const ResultSchema = z.strictObject({ model: z.string(), prevented: z.array(PreventedSchema) });

/** Look again at what a model found in single files, and note what other files may prevent. */
export async function recheckCorpus(
  store: ContentStore,
  corpus: Corpus,
  snapshot: Snapshot,
  options: AssessCorpusOptions,
): Promise<void> {
  const { ai, model, signal, seed, strategy = strategyFor(model), reference = null } = options;
  const version = recheckVersion(strategy, reference);
  const { material } = gather(store, corpus, snapshot, {
    ...{ model, strategy, reference, maxFiles: MAX_FILES },
    links: true,
  });
  const prevented = await recheckFindings(material, {
    ...{ ai, model, signal, seed, strategy, reference },
    settled: store.listAnswers(corpus.id).filter(({ outcome }) => outcome === 'not-a-problem'),
    onStep: (done, total) => options.onProgress?.({ stage: 'rechecking', done, total }),
    remember: rememberIn(store, snapshot, { analyzer: STEP, version }),
  });
  const key = { subject: snapshot.root, analyzer: RESULT, version, settings: model };
  store.putResults([{ key, value: { model, prevented } satisfies z.infer<typeof ResultSchema> }]);
}

/** What a model noted when it last looked again, which may be about an earlier snapshot. */
export function latestRecheck(store: ContentStore, snapshot: Snapshot): Prevented[] {
  return newestResult(store, snapshot, RESULT, ResultSchema)?.prevented ?? [];
}
