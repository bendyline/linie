import type { FileChange } from './corpus.ts';
import type { Capability, Place } from './finding.ts';

/**
 * How the built-in checks dealt with a file. `pending` and `failed` mean that
 * nothing is known, `binary` and `too-large` that the text checks do not apply.
 */
export type FileStatus = 'analyzed' | 'binary' | 'too-large' | 'failed' | 'pending' | 'link';

/**
 * Whether a model read a file. Null when no model will: Linie has no model read files of its kind,
 * or the built-in checks could not read it either. `unread` is still to come. So is `outdated`, which
 * another model read, or this one when Linie asked something else. A model `skipped` one that is too
 * long or minified, and one that `failed` is tried again.
 */
export type FileReviewStatus = 'reviewed' | 'unread' | 'outdated' | 'skipped' | 'failed' | null;

/** One file in a snapshot, for lists. */
export interface FileSummary {
  path: string;
  status: FileStatus;
  review: FileReviewStatus;
}

/** Parts of a document that Linie could not read, or not to their end. */
export interface UnreadParts {
  reason: 'picture' | 'macros' | 'binary' | 'malformed' | 'unsupported' | 'limit';
  count: number;
  /** Some of them. Untrusted text. */
  names: string[];
}

/** What a model said when it read a file. Its words are untrusted text. */
export type FileReviewDetails =
  | {
      status: 'reviewed';
      model: string;
      purpose: string;
      /** Where data from outside enters, or "none". */
      untrustedInput: string;
      /** Concerns that did not hold up, and why. */
      setAside: { rule: string; title: string; line: number; why: string }[];
    }
  | { status: 'skipped' | 'failed'; reason: string };

/** Everything Linie holds about one file, except its findings. */
export interface FileDetails {
  path: string;
  hash: string;
  status: FileStatus;
  /** Why it could not be checked. */
  problem: string | null;
  /** What kind of file the checks took it for, such as `javascript`. */
  kind: string;
  place: Place;
  bytes: number | null;
  lines: number | null;
  capabilities: Capability[];
  /** When Linie first saw this exact content, in any corpus. */
  firstSeenAt: number | null;
  /** How it differs from the snapshot before, or null when it does not. */
  change: Extract<FileChange['type'], 'added' | 'modified'> | null;
  /** Null when no model has read it. */
  review: FileReviewDetails | null;
  /** Null when there is nothing to show. Untrusted, and not shortened or masked. */
  text: string | null;
  /** What the text lacks, or why there is none. `document` when it is what Linie read from one. */
  textNote: 'binary' | 'changed' | 'shortened' | 'link' | 'document' | null;
  /** What Linie could not read in a document. Null for any other file. */
  unread: UnreadParts[] | null;
}
