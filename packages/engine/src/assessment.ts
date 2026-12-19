import {
  type Assessment,
  AssessmentSchema,
  type Corpus,
  LinieError,
  type ScanProgress,
  type Snapshot,
} from '@bendyline/linie';
import type { ContentStore } from '@bendyline/linie-store';
import {
  type ProjectFile,
  type ProjectMaterial,
  assessProject,
  assessmentVersion,
} from './ai/assess.ts';
import { importsOf } from './ai/imports.ts';
import type { AiPort } from './ai/port.ts';
import { DEFAULT_STRATEGY, type Strategy } from './ai/strategy.ts';
import { type FileAnalysis, decode } from './analyzers/analyze-content.ts';
import { fileKind, placeOf } from './analyzers/file-kind.ts';
import { contentOf, contentRequest } from './content.ts';
import { builtInKey, newestReview } from './findings.ts';
import { planReviews } from './review.ts';

const STEP = 'ai-assessment-step';
const RESULT = 'ai-assessment';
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
  seed?: number | undefined;
}

/** Have a model assess the latest snapshot as a whole, and store the result. */
export async function assessCorpus(
  store: ContentStore,
  corpus: Corpus,
  snapshot: Snapshot,
  options: AssessCorpusOptions,
): Promise<Assessment> {
  const { ai, model, signal, seed, strategy = DEFAULT_STRATEGY } = options;
  const version = assessmentVersion(strategy);
  const { material, reviewed, eligible } = gather(store, corpus, snapshot, model, strategy);
  if (material.files.length === 0) {
    throw new LinieError(`"${corpus.name}" has no code to assess. Scan it first.`);
  }
  const steps = await assessProject(material, {
    ai,
    model,
    signal,
    strategy,
    seed,
    onStep: (done, total) => options.onProgress?.({ stage: 'assessing', done, total }),
    remember: async (key, work, isUsable) => {
      // Tied to the snapshot, but found by the question, which holds all it depends on.
      const address = { analyzer: STEP, version, settings: key };
      const earlier = store.findResult(address) as { answer: never } | undefined;
      if (earlier) return earlier.answer;
      const answer = await work();
      if (isUsable(answer)) {
        store.putResults([{ key: { ...address, subject: snapshot.root }, value: { answer } }]);
      }
      return answer;
    },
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

/** The last assessment of a corpus, which may be about an earlier snapshot. */
export function latestAssessment(store: ContentStore, snapshot: Snapshot): Assessment | null {
  let current: Snapshot | null = snapshot;
  for (let back = 0; current && back < MAX_SNAPSHOTS_BACK; back++) {
    const { data } = AssessmentSchema.safeParse(store.getNewestResult(current.root, RESULT));
    if (data) return data;
    current = current.parentId === null ? null : store.getSnapshot(current.parentId);
  }
  return null;
}

/** Collect what the questions need. Files come in order of importance. */
function gather(
  store: ContentStore,
  corpus: Corpus,
  snapshot: Snapshot,
  model: string,
  strategy: Strategy,
) {
  const all = [...store.listFiles(snapshot.root)].filter((file) => file.kind === 'file');
  const hashes = new Map(all.map((file) => [file.path, file.hash]));
  const { order } = planReviews(store, snapshot, { model, strategy });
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
  const { links, checkAssumptions } = strategy.project;
  const material: ProjectMaterial = {
    files: files.slice(0, MAX_FILES).map((file) => {
      const text = links || checkAssumptions ? read(file.path) : null;
      return text ? { ...file, imports: importsOf(file.path, text, paths) } : file;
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
    if (fileKind(path) === 'git-hook') continue;
    const folder = path.split('/').slice(0, -1).slice(0, 2).join('/') || '.';
    counts.set(folder, (counts.get(folder) ?? 0) + 1);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_FOLDERS)
    .map(([folder, count]) => `${folder}/ (${count} files)`)
    .sort();
}
