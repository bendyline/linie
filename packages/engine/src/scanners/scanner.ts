import type { CorpusSource, FileFinding, ScannerId } from '@bendyline/linie';

/** One file on GitHub, by its exact content. */
export interface ScannerDownload {
  url: string;
  /** Of the archive, a `.tar.gz`. */
  bytes: number;
  sha256: string;
  /** The program in it, the only file that Linie keeps. */
  program: string;
  programSha256: string;
}

/** What a scanner says about the copies it was given. As untrusted as the files themselves. */
export interface ScannerReport {
  /** The copies it read to their end. A scanner may leave one out without saying so. */
  read: ReadonlySet<string>;
  found: readonly { file: string; finding: FileFinding }[];
}

/**
 * A scanner of others: which program it is, and how Linie asks it and reads its answer. It gets
 * copies with names that Linie chose, so nothing in a scanned folder can tell it what to do.
 */
export interface Scanner {
  id: ScannerId;
  name: string;
  version: string;
  /** Raise it when anything below changes, so that old results are not taken for new ones. */
  revision: number;
  what: string;
  origin: string;
  license: string;
  /** By platform and processor, such as `darwin-arm64`. It cannot run anywhere else. */
  downloads: Readonly<Record<string, ScannerDownload>>;
  /** Whether it finds anything that matters in this kind of corpus. */
  appliesTo(source: CorpusSource): boolean;
  /** What to call a copy of a file. The same content under the same name has the same result. */
  nameOf(path: string): string;
  /** The text to give it. `mark` is random and different in each run. */
  copyOf(text: string, mark: string): string;
  /** Its settings, in a file of Linie's. */
  config(mark: string): string;
  /** It starts in the folder with the copies. */
  args(paths: { config: string; report: string }): string[];
  /** Fails when the report is not what this scanner writes. */
  read(report: string, mark: string): ScannerReport;
  /** Whether a finding of Linie's own checks on the same line is about the very same thing. */
  isSame(finding: FileFinding, own: FileFinding): boolean;
}

export function scannerDownload(
  { downloads }: Scanner,
  platform = process.platform,
  arch = process.arch,
): ScannerDownload | null {
  return downloads[`${platform}-${arch}`] ?? null;
}
