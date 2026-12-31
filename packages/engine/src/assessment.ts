import { hash } from 'node:crypto';
import {
  type Assessment,
  AssessmentSchema,
  type Corpus,
  type Finding,
  LinieError,
  type ScanProgress,
  type Snapshot,
  isGitsOwn,
} from '@bendyline/linie';
import type { ContentStore, ResultKey } from '@bendyline/linie-store';
import type { ZodType } from 'zod';
import {
  type AssessOptions,
  type Given,
  GivenSchema,
  assessProject,
  assessmentVersion,
} from './ai/assess.ts';
import { importsOf, packagesOf } from './ai/imports.ts';
import type { ProjectFile, ProjectMaterial } from './ai/material.ts';
import type { AiPort } from './ai/port.ts';
import type { Reference } from './ai/reference.ts';
import type { KeptTurns } from './ai/research/turns.ts';
import { type Strategy, strategyFor } from './ai/strategy.ts';
import { type FileAnalysis, decode } from './analyzers/analyze-content.ts';
import { placeOf } from './analyzers/file-kind.ts';
import { contentOf, contentRequest } from './content.ts';
import type { Documents } from './documents.ts';
import { builtInKey, newestReview } from './findings.ts';
import { keptTurnsIn, openResearch } from './research.ts';
import { planReviews } from './review.ts';

const STEP = 'ai-assessment-step';
const RESULT = 'ai-assessment';
/** Where an assessment keeps what it works out. */
export const ASSESSMENT_ANALYZERS = [STEP, RESULT] as const;
/** Enough to describe a large project, few enough to fit in one question. */
const MAX_FILES = 400;
const MAX_FOLDERS = 60;
const INTRODUCTION_CHARS = 2500;
/** A very old assessment describes another project. */
const MAX_SNAPSHOTS_BACK = 50;

export interface AssessCorpusOptions {
  ai: AiPort;
  model: string;
  signal?: AbortSignal | undefined;
  onProgress?: ((progress: ScanProgress) => void) | undefined;
  strategy?: Strategy | undefined;
  reference?: Reference | null | undefined;
  seed?: number | undefined;
  /** Open findings of the snapshot, for a strategy that investigates with tools. */
  findings?: readonly Finding[] | undefined;
  /** Where finished turns are kept. Defaults to the store. */
  turns?: KeptTurns | undefined;
  documents: Documents;
  /** Steps to start from instead of asking a model for them. */
  given?: Given | undefined;
}

/** Have a model assess the latest snapshot as a whole, and store the result. */
export async function assessCorpus(
  store: ContentStore,
  corpus: Corpus,
  snapshot: Snapshot,
  options: AssessCorpusOptions,
): Promise<Assessment> {
  const { ai, model, signal, seed, strategy = strategyFor(model), reference = null } = options;
  const given = options.given && GivenSchema.parse(options.given);
  // What it was handed shapes the answers as much as the questions do.
  const asked = assessmentVersion(strategy, reference);
  const version = given ? hash('sha256', JSON.stringify([asked, given])).slice(0, 12) : asked;
  const { links, checkAssumptions, bundleChars } = strategy.project;
  const { material, reviewed, eligible } = gather(store, corpus, snapshot, {
    ...{ model, strategy, reference, maxFiles: MAX_FILES },
    links: links || checkAssumptions || bundleChars > 0,
  });
  if (material.files.length === 0) {
    throw new LinieError(`"${corpus.name}" has no code to assess. Scan it first.`);
  }
  const research =
    strategy.project.investigate === 'tools'
      ? {
          project: openResearch(store, corpus, snapshot, {
            order: material.files.map((file) => file.path),
            findings: options.findings ?? [],
            reference,
            documents: options.documents,
          }),
          keep: options.turns ?? keptTurnsIn(store, snapshot),
        }
      : undefined;
  const steps = await assessProject(material, {
    ai,
    model,
    signal,
    strategy,
    reference,
    seed,
    research,
    given,
    onStep: (done, total) => options.onProgress?.({ stage: 'assessing', done, total }),
    remember: rememberIn(store, snapshot, { analyzer: STEP, version }),
  });
  const assessment = AssessmentSchema.parse({
    model,
    root: snapshot.root,
    finishedAt: Date.now(),
    basis: { reviewed, eligible },
    ...steps,
  });
  const key = {
    subject: snapshot.root,
    analyzer: RESULT,
    version,
    settings: model,
  };
  store.putResults([{ key, value: assessment }]);
  return assessment;
}

/** Keeps the answer to each question, so that after a change only what it affects is asked again. */
export function rememberIn(
  store: ContentStore,
  snapshot: Snapshot,
  name: Pick<ResultKey, 'analyzer' | 'version'>,
): AssessOptions['remember'] {
  return async (key, work, isUsable) => {
    // Tied to the snapshot, but found by the question, which holds all it depends on.
    const address = { ...name, settings: key };
    const earlier = store.findResult(address) as { answer: never } | undefined;
    if (earlier) return earlier.answer;
    const answer = await work();
    if (isUsable(answer)) {
      store.putResults([{ key: { ...address, subject: snapshot.root }, value: { answer } }]);
    }
    return answer;
  };
}

/** The last assessment of a corpus, which may be about an earlier snapshot. */
export function latestAssessment(store: ContentStore, snapshot: Snapshot): Assessment | null {
  return newestResult(store, snapshot, RESULT, AssessmentSchema);
}

/** The newest result about a snapshot as a whole, or about one before it. */
export function newestResult<Result>(
  store: ContentStore,
  snapshot: Snapshot,
  analyzer: string,
  schema: ZodType<Result>,
): Result | null {
  let current: Snapshot | null = snapshot;
  for (let back = 0; current && back < MAX_SNAPSHOTS_BACK; back++) {
    const { data } = schema.safeParse(store.getNewestResult(current.root, analyzer));
    if (data) return data;
    current = current.parentId === null ? null : store.getSnapshot(current.parentId);
  }
  return null;
}

/** Collect what the questions need. Files come in order of importance. */
export function gather(
  store: ContentStore,
  corpus: Corpus,
  snapshot: Snapshot,
  {
    model,
    strategy,
    reference,
    maxFiles,
    links,
  }: {
    model: string;
    strategy: Strategy;
    reference: Reference | null;
    maxFiles: number;
    /** Whether to find out which files import each other. Reads every file. */
    links: boolean;
  },
) {
  const all = [...store.listFiles(snapshot.root)].filter(
    (file) => file.kind === 'file' && !isGitsOwn(corpus.source, file.path),
  );
  const hashes = new Map(all.map((file) => [file.path, file.hash]));
  const { order } = planReviews(store, corpus, snapshot, { model, strategy, reference });
  const inSource = order.filter((path) => placeOf(path) !== 'test');

  let reviewed = 0;
  const files = inSource.map((path): ProjectFile => {
    const hash = hashes.get(path) as string;
    const analysis = store.getResult(builtInKey({ path, hash })) as FileAnalysis | undefined;
    const review = newestReview(store, hash);
    const known = review?.status === 'reviewed' ? review : null;
    if (known) reviewed += 1;
    return {
      path,
      hash,
      lines: analysis?.status === 'analyzed' ? analysis.lines : 0,
      capabilities: analysis?.status === 'analyzed' ? analysis.capabilities : [],
      purpose: known?.purpose || null,
      untrustedInput: known?.untrustedInput || null,
      assumes: known?.assumes || null,
      passesOn: known?.passesOn || null,
      imports: [],
      findings: (known?.findings ?? []).filter(({ rule }) => rule !== 'ai/addresses-reviewer'),
    };
  });

  const read = (path: string): string | null => {
    const hash = hashes.get(path);
    if (!hash) return null;
    try {
      const content = contentOf(contentRequest(store, corpus, { path, hash }));
      return content && decode(content);
    } catch {
      return null;
    }
  };
  const paths = new Set(files.map((file) => file.path));
  const packages = links ? packagesOf(hashes.keys(), read) : undefined;
  const material: ProjectMaterial = {
    files: files.slice(0, maxFiles).map((file) => {
      const text = links ? read(file.path) : null;
      return text ? { ...file, imports: importsOf(file.path, text, paths, packages) } : file;
    }),
    folders: countFolders(all.map((file) => file.path)),
    introductions: all
      .filter(({ path }) =>
        /^(?:[^/]+\/)?(?:readme(?:\.md)?|package\.json|pyproject\.toml|cargo\.toml|go\.mod)$/i.test(
          path,
        ),
      )
      .slice(0, 4)
      .flatMap(({ path }) => {
        const text = read(path);
        return text ? [{ path, text: text.slice(0, INTRODUCTION_CHARS) }] : [];
      }),
    read,
  };
  return { material, reviewed, eligible: files.length };
}

/** The folders that hold the most files, two levels deep. */
function countFolders(paths: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const path of paths) {
    const folder = path.split('/').slice(0, -1).slice(0, 2).join('/') || '.';
    counts.set(folder, (counts.get(folder) ?? 0) + 1);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_FOLDERS)
    .map(([folder, count]) => `${folder}/ (${count} files)`)
    .sort();
}
