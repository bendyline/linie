import { z } from 'zod';
import type { Assessment } from './assessment.ts';
import type { Corpus, Snapshot } from './corpus.ts';
import type { Coverage, Finding } from './finding.ts';
import type { GitState } from './git.ts';
import type { ScannerCoverage } from './scanner.ts';
import type { KeptAnswer } from './work-list.ts';

/** How deep a scan goes. */
export const ScanProfileSchema = z.enum([
  /** The fixed checks only. */
  'light',
  /** Also has a model read the most important files. */
  'core',
  /** Has a model read every file worth reading, for as long as it takes. */
  'project',
  /** The same for everything that the project depends on, after the project itself. */
  'full',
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
  stage:
    | 'reading'
    | 'downloading'
    | 'checking'
    /** The wording check looks for text that others should not read. */
    | 'wording'
    /** Scanners of others that the user added check the files. */
    | 'scanning'
    | 'reviewing'
    | 'rechecking'
    /** A model reads what people wrote, for the wording check. */
    | 'reviewing-wording'
    | 'reviewing-pictures'
    | 'assessing';
  /** Includes what was already done before this scan. */
  done: number;
  /** Not known while reading files or a website. */
  total: number | null;
  /** How far all files are by now. Missing before Linie knows which files there are. */
  files?: StageCounts | undefined;
  /** How far each package is. Only for a corpus that holds packages. */
  packages?: StageCounts | undefined;
  /** Set while a scan of a project is busy with what the project depends on. */
  part?: 'dependencies' | undefined;
}

/**
 * How far Linie got with a file, the deepest look first. Every file is at exactly one stage. The
 * last three are where it ends for files that Linie cannot look into.
 */
export const FILE_STAGES = [
  /** The built-in checks and a model read it. */
  'reviewed',
  /** The built-in checks read it. It is worth a model's reading, which it has not had yet. */
  'unread',
  /** Only the built-in checks read it, and no model reads its kind. */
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
  return { reviewed: 0, unread: 0, analyzed: 0, pending: 0, binary: 0, 'too-large': 0, failed: 0 };
}

/**
 * The same numbers as `coverage` and `review`, with every file counted once. Before a model has
 * answered for any file, nothing says which files it could read, so they all count as `analyzed`.
 */
export function stageCounts({
  coverage,
  review,
}: Pick<ScanResult, 'coverage' | 'review'>): StageCounts {
  const reviewed = review?.reviewed ?? 0;
  const unread = review ? review.eligible - reviewed : 0;
  return {
    reviewed,
    unread,
    analyzed: coverage.analyzed - reviewed - unread,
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
  /** The scanners of others that the user added, where they have something to look for. */
  scanners: ScannerCoverage[];
  /** What a model has read, or null when none was used. */
  review: ReviewCoverage | null;
  /** A model's view of the project as a whole, possibly of an earlier snapshot. */
  assessment: Assessment | null;
  /** Worst first. Includes findings the user has dismissed. */
  findings: Finding[];
  /** How each npm package stands, worst first, or null for other kinds of corpus. */
  packages: PackageHealth[] | null;
  /** What a folder depends on, or null when it names nothing, and for other kinds of corpus. */
  dependencies: Dependencies | null;
  /** The repository a folder is in, or null when it is in none, and for other kinds of corpus. */
  git: GitState | null;
  /**
   * Whether Linie also asked a website for files it does not link to, which it
   * does only for the owner. Null for other kinds of corpus.
   */
  askedForHidden: boolean | null;
  /** Compared with the snapshot before, or null when there is none. */
  changes: FindingChanges | null;
  /** What whoever worked on findings said about them, the latest first. Claims, not decisions. */
  answers: KeptAnswer[];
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
  /** How far Linie is with its files. One that is behind holds back the whole package. */
  stage: FileStage;
}

/** The packages that the lockfiles of a project install. Linie needs no network to list them. */
export interface Dependencies {
  /** The corpus that holds them, or null while Linie was never asked to check them. */
  corpusId: string | null;
  checkedAt: number | null;
  /** Packages at each stage. One that Linie read for another project counts as read here too. */
  stages: StageCounts;
  /** How each package stands, worst first, or null before the first check. */
  packages: PackageHealth[] | null;
  /** Lists of dependencies that Linie cannot use, which must not be taken for an all-clear. */
  unread: UnreadList[];
}

export interface UnreadList {
  path: string;
  /** A sentence without its full stop. */
  why: string;
}

export interface ReviewCoverage {
  /** Files a model could usefully read. */
  eligible: number;
  /** Read by the model that is chosen now, asked as Linie asks it now. */
  reviewed: number;
  /**
   * Read only by another model, or when Linie asked something else. A scan reads them again. Until
   * then, what was found in them stays.
   */
  outdated: number;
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
  /**
   * Findings in code that has changed, and that what found them has not looked at since: mostly
   * those of a model. They are not in the list of findings, which does not mean that they are gone.
   */
  unsettled: Finding[];
}
