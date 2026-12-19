import { z } from 'zod';
import type { Assessment } from './assessment.ts';
import type { Corpus, Snapshot } from './corpus.ts';
import type { Coverage, Finding } from './finding.ts';

/** How deep a scan goes. */
export const ScanProfileSchema = z.enum([
  /** The fixed checks only. */
  'light',
  /** Also has a model read the most important files. */
  'standard',
  /** Has a model read every file worth reading, for as long as it takes. */
  'comprehensive',
]);
export type ScanProfile = z.infer<typeof ScanProfileSchema>;

export const ScanSchema = z.strictObject({
  id: z.number().int(),
  corpusId: z.string(),
  snapshotId: z.number().int().nullable(),
  profile: ScanProfileSchema,
  /** `stopped` can be continued by scanning again; finished work is kept. */
  state: z.enum(['running', 'stopped', 'done']),
  done: z.number().int(),
  total: z.number().int(),
  startedAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Scan = z.infer<typeof ScanSchema>;

export interface ScanProgress {
  stage: 'reading' | 'downloading' | 'checking' | 'reviewing' | 'rechecking' | 'assessing';
  /** Includes what was already done before this scan. */
  done: number;
  /** Not known while reading files or a website. */
  total: number | null;
  /** How far all files are by now. Missing before Linie knows which files there are. */
  files?: StageCounts | undefined;
}

/**
 * How far Linie got with a file, the deepest look first. Every file is at exactly one stage. The
 * last three are where it ends for files that Linie cannot look into.
 */
export const FILE_STAGES = [
  /** The built-in checks and a model read it. */
  'reviewed',
  /** Only the built-in checks read it. */
  'analyzed',
  'pending',
  /** Not text, so the text checks do not apply. */
  'binary',
  'too-large',
  'failed',
] as const;
export type FileStage = (typeof FILE_STAGES)[number];
export type StageCounts = Record<FileStage, number>;

export function noStages(): StageCounts {
  return { reviewed: 0, analyzed: 0, pending: 0, binary: 0, 'too-large': 0, failed: 0 };
}

/** The same numbers as `coverage` and `review`, with every file counted once. */
export function stageCounts({
  coverage,
  review,
}: Pick<ScanResult, 'coverage' | 'review'>): StageCounts {
  const reviewed = review?.reviewed ?? 0;
  return {
    reviewed,
    analyzed: coverage.analyzed - reviewed,
    pending: coverage.pending,
    binary: coverage.binary,
    'too-large': coverage.tooLarge,
    failed: coverage.failed,
  };
}

/** Everything known about one snapshot. Reports are made from this. */
export interface ScanResult {
  corpus: Corpus;
  snapshot: Snapshot;
  coverage: Coverage;
  /** What a model has read, or null when none was used. */
  review: ReviewCoverage | null;
  /** A model's view of the project as a whole, possibly of an earlier snapshot. */
  assessment: Assessment | null;
  /** Worst first. Includes findings the user has dismissed. */
  findings: Finding[];
  /** How each npm package stands, worst first, or null for other kinds of corpus. */
  packages: PackageHealth[] | null;
  /**
   * Whether Linie also asked a website for files it does not link to, which it
   * does only for the owner. Null for other kinds of corpus.
   */
  askedForHidden: boolean | null;
  /** Compared with the snapshot before, or null when there is none. */
  changes: FindingChanges | null;
}

export const PACKAGE_VERDICTS = ['danger', 'attention', 'look', 'unknown', 'ok'] as const;

export interface PackageHealth {
  name: string;
  version: string;
  /**
   * `danger`: do not use it. `attention`: something serious to check.
   * `look`: something worth knowing. `unknown`: Linie could not check it, so
   * this is not an all-clear. `ok`: nothing was found.
   */
  verdict: (typeof PACKAGE_VERDICTS)[number];
  /** The titles of what was found, worst first, without repeats. */
  reasons: string[];
}

export interface ReviewCoverage {
  /** Files a model could usefully read. */
  eligible: number;
  reviewed: number;
  /** Too long, or minified. */
  skipped: number;
  /** The model gave no usable answer. Tried again later. */
  failed: number;
  /** Concerns dropped: they misquoted the file, or a second look did not confirm them. */
  setAside: number;
  models: string[];
}

export interface FindingChanges {
  sinceSnapshot: number;
  /** Fingerprints of findings in code that is new or changed. */
  added: string[];
  /** Findings that went away with the code they were in. */
  resolved: Finding[];
}
