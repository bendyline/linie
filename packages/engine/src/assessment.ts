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
  ASSESSMENT_VERSION,
  type ProjectFile,
  type ProjectMaterial,
  type StepName,
  assessProject,
} from './ai/assess.ts';
import type { AiPort } from './ai/port.ts';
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
  skip?: readonly StepName[] | undefined;
}

/** Have a model assess the latest snapshot as a whole, and store the result. */
export async function assessCorpus(
  store: ContentStore,
  corpus: Corpus,
  snapshot: Snapshot,
  options: AssessCorpusOptions,
): Promise<Assessment> {
  const { ai, model, signal } = options;
  const { material, reviewed, eligible } = gather(store, corpus, snapshot, model);
  if (material.files.length === 0) {
    throw new LinieError(`"${corpus.name}" has no code to assess. Scan it first.`);
  }
  const steps = await assessProject(material, {
    ai,
    model,
    signal,
    skip: new Set(options.skip),
    onStep: (done, total) => options.onProgress?.({ stage: 'assessing', done, total }),
    remember: async (key, work, isUsable) => {
      // Tied to the snapshot, but found by the question, which holds all it depends on.
      const address = { analyzer: STEP, version: ASSESSMENT_VERSION, settings: key };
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
    version: ASSESSMENT_VERSION,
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
function gather(store: ContentStore, corpus: Corpus, snapshot: Snapshot, model: string) {
  const all = [...store.listFiles(snapshot.root)].filter((file) => file.kind === 'file');
  const hashes = new Map(all.map((file) => [file.path, file.hash]));
  const { order } = planReviews(store, snapshot, { model });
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
  const material: ProjectMaterial = {
    files: files.slice(0, MAX_FILES),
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
