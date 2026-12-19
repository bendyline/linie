import { type FileStage, type Snapshot, type StageCounts, noStages } from '@bendyline/linie';
import type { ContentStore, ResultKey } from '@bendyline/linie-store';
import type { FileReview } from './ai/file-review.ts';
import { isReviewable } from './ai/priority.ts';
import type { FileAnalysis } from './analyzers/analyze-content.ts';
import { type FileKind, fileKind } from './analyzers/file-kind.ts';
import { builtInKey, newestReview } from './findings.ts';

/** Files with the same content, which get their results together. */
interface Group {
  kind: FileKind;
  files: number;
  checks: FileAnalysis['status'] | 'pending';
  isReviewed: boolean;
}

/**
 * Counts how far Linie is with the files of a snapshot, and keeps up while a scan works on them.
 * It says the same as `collectFindings`, which is too slow to ask after every file.
 */
export class Tally {
  readonly #counts = noStages();
  readonly #groups = new Map<string, Group[]>();

  constructor(store: ContentStore, snapshot: Snapshot) {
    for (const file of store.listFiles(snapshot.root)) {
      if (file.kind !== 'file') continue;
      const kind = fileKind(file.path);
      const groups = this.#groups.get(file.hash) ?? [];
      let group = groups.find((other) => other.kind === kind);
      if (!group) {
        const analysis = store.getResult(builtInKey(file)) as FileAnalysis | undefined;
        group = {
          kind,
          files: 0,
          checks: analysis?.status ?? 'pending',
          isReviewed: isReviewable(kind) && newestReview(store, file.hash)?.status === 'reviewed',
        };
        this.#groups.set(file.hash, [...groups, group]);
      }
      group.files += 1;
      this.#counts[stageOf(group)] += 1;
    }
  }

  get counts(): StageCounts {
    return { ...this.#counts };
  }

  /** The built-in checks are done with some content. It can also be content of another snapshot. */
  checked({ subject, settings }: ResultKey, { status }: FileAnalysis): void {
    this.#change(subject, (group) => {
      if (group.kind === settings) group.checks = status;
    });
  }

  reviewed({ subject }: ResultKey, { status }: FileReview): void {
    this.#change(subject, (group) => {
      group.isReviewed = isReviewable(group.kind) && status === 'reviewed';
    });
  }

  #change(hash: string, change: (group: Group) => void): void {
    for (const group of this.#groups.get(hash) ?? []) {
      this.#counts[stageOf(group)] -= group.files;
      change(group);
      this.#counts[stageOf(group)] += group.files;
    }
  }
}

function stageOf({ checks, isReviewed }: Group): FileStage {
  return checks === 'analyzed' && isReviewed ? 'reviewed' : checks;
}
