import {
  type CorpusSource,
  type FileStage,
  type Snapshot,
  type StageCounts,
  holdsPackages,
  noStages,
} from '@bendyline/linie';
import type { ContentStore, ResultKey } from '@bendyline/linie-store';
import type { FileReview } from './ai/file-review.ts';
import { isForReview } from './ai/priority.ts';
import type { FileAnalysis } from './analyzers/analyze-content.ts';
import { type FileKind, fileKind } from './analyzers/file-kind.ts';
import { type ReviewQuestion, builtInKey, reviewsOf } from './findings.ts';
import { packageOf, stageOfPackage } from './npm/stage.ts';

/** Files with the same content, which get their results together. */
interface Group {
  kind: FileKind;
  /** Whether a model should read them. */
  isForReview: boolean;
  files: number;
  checks: FileAnalysis['status'] | 'pending';
  isReviewed: boolean;
  /** How many of them each package has. Empty for a corpus without packages. */
  packages: Map<Package, number>;
}

interface Package {
  files: StageCounts;
  stage: FileStage;
}

/**
 * Counts how far Linie is with the files of a snapshot, and keeps up while a scan works on them.
 * It says the same as `collectFindings`, which is too slow to ask after every file.
 */
export class Tally {
  readonly #counts = noStages();
  readonly #groups = new Map<string, Group[]>();
  readonly #packages: StageCounts | null;

  constructor(
    store: ContentStore,
    source: CorpusSource,
    snapshot: Snapshot,
    question: ReviewQuestion | null,
  ) {
    const packages = new Map<string, Package>();
    for (const file of store.listFiles(snapshot.root)) {
      if (file.kind !== 'file') continue;
      const kind = fileKind(file.path);
      const groups = this.#groups.get(file.hash) ?? [];
      const isWanted = isForReview(source, file.path);
      let group = groups.find((other) => other.kind === kind && other.isForReview === isWanted);
      if (!group) {
        const analysis = store.getResult(builtInKey(file)) as FileAnalysis | undefined;
        group = {
          kind,
          isForReview: isWanted,
          files: 0,
          checks: analysis?.status ?? 'pending',
          isReviewed:
            isWanted && reviewsOf(store, file.hash, question).current?.status === 'reviewed',
          packages: new Map(),
        };
        this.#groups.set(file.hash, [...groups, group]);
      }
      group.files += 1;
      if (!holdsPackages(source)) continue;
      const id = packageOf(file.path);
      const item = packages.get(id) ?? { files: noStages(), stage: 'pending' };
      packages.set(id, item);
      group.packages.set(item, (group.packages.get(item) ?? 0) + 1);
    }
    for (const group of [...this.#groups.values()].flat()) this.#add(group, 1);

    this.#packages = holdsPackages(source) ? noStages() : null;
    if (!this.#packages) return;
    for (const item of packages.values()) {
      item.stage = stageOfPackage(item.files);
      this.#packages[item.stage] += 1;
    }
    // These have no files at all.
    const missing = snapshot.omissions.filter(({ reason }) => reason === 'not-downloaded');
    this.#packages.failed += missing.length;
  }

  get counts(): StageCounts {
    return { ...this.#counts };
  }

  /** The packages at each stage, when the corpus holds packages. */
  get packages(): StageCounts | undefined {
    return this.#packages ? { ...this.#packages } : undefined;
  }

  /** The built-in checks are done with some content. It can also be content of another snapshot. */
  checked({ subject, settings }: ResultKey, { status }: FileAnalysis): void {
    this.#change(subject, (group) => {
      if (group.kind === settings) group.checks = status;
    });
  }

  reviewed({ subject }: ResultKey, { status }: FileReview): void {
    this.#change(subject, (group) => {
      group.isReviewed = group.isForReview && status === 'reviewed';
    });
  }

  #change(hash: string, change: (group: Group) => void): void {
    for (const group of this.#groups.get(hash) ?? []) {
      this.#add(group, -1);
      change(group);
      this.#add(group, 1);
      if (!this.#packages) continue;
      for (const item of group.packages.keys()) {
        this.#packages[item.stage] -= 1;
        item.stage = stageOfPackage(item.files);
        this.#packages[item.stage] += 1;
      }
    }
  }

  /** Count the files of a group where they are now, or take them away again with -1. */
  #add(group: Group, sign: 1 | -1): void {
    const stage = stageOf(group);
    this.#counts[stage] += sign * group.files;
    for (const [{ files }, amount] of group.packages) files[stage] += sign * amount;
  }
}

function stageOf({ isForReview, checks, isReviewed }: Group): FileStage {
  if (checks !== 'analyzed' || !isForReview) return checks;
  return isReviewed ? 'reviewed' : 'unread';
}
