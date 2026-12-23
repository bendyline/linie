import {
  type CorpusSource,
  type FileFinding,
  FileFindingSchema,
  type ScannerCoverage,
  type ScannerId,
} from '@bendyline/linie';
import type { ContentStore, ResultKey, SnapshotFile } from '@bendyline/linie-store';
import { z } from 'zod';
import type { Scanner } from './scanner.ts';

const ResultSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('analyzed'), findings: z.array(FileFindingSchema) }),
  /** The scanner left it out, or had to be stopped on it. The same version would do so again. */
  z.strictObject({ status: z.literal('skipped'), reason: z.string() }),
]);
/** What a scanner of others says about one file. A file without one is still to do. */
export type ScannerResult = z.infer<typeof ResultSchema>;

const RunSchema = z.strictObject({ problem: z.string().nullable() });

type File = Pick<SnapshotFile, 'path' | 'hash'>;

/** The analyzers under which results of a scanner are kept: about files, and about whole snapshots. */
export const scannerAnalyzers = (id: ScannerId): string[] => [id, `${id}/run`];

const versionOf = ({ version, revision }: Scanner) => `${version}-${revision}`;

export function scannerKey(scanner: Scanner, { path, hash }: File): ResultKey {
  return {
    subject: hash,
    analyzer: scanner.id,
    version: versionOf(scanner),
    settings: scanner.nameOf(path),
  };
}

export function scannerResult(
  store: ContentStore,
  scanner: Scanner,
  file: File,
): ScannerResult | undefined {
  return ResultSchema.safeParse(store.getResult(scannerKey(scanner, file))).data;
}

/** The same from any version, for content that may be gone and cannot be scanned again. */
export function anyScannerResult(
  store: ContentStore,
  scanner: Scanner,
  file: File,
): ScannerResult | undefined {
  return (
    scannerResult(store, scanner, file) ??
    ResultSchema.safeParse(store.getLatestResult(scannerKey(scanner, file))).data
  );
}

export const scannerFindings = (result: ScannerResult | undefined): readonly FileFinding[] =>
  result?.status === 'analyzed' ? result.findings : [];

const runKey = (scanner: Scanner, root: string): ResultKey => ({
  subject: root,
  analyzer: `${scanner.id}/run`,
  version: versionOf(scanner),
  settings: '',
});

/** Keep why a scanner could not run on a snapshot, or that it could. */
export function noteRun(
  store: ContentStore,
  scanner: Scanner,
  root: string,
  problem: string | null,
): void {
  store.putResults([{ key: runKey(scanner, root), value: { problem } }]);
}

/** Counts what the scanners that apply did with the files of a snapshot. */
export class ScannerTally {
  readonly #counts: { scanner: Scanner; files: number; checked: number; skipped: number }[];

  constructor(scanners: readonly Scanner[], source: CorpusSource) {
    this.#counts = scanners
      .filter((scanner) => scanner.appliesTo(source))
      .map((scanner) => ({ scanner, files: 0, checked: 0, skipped: 0 }));
  }

  /** Count a file that Linie's own checks could read. */
  add(store: ContentStore, file: File): void {
    for (const count of this.#counts) {
      const result = scannerResult(store, count.scanner, file);
      count.files += 1;
      if (result?.status === 'analyzed') count.checked += 1;
      if (result?.status === 'skipped') count.skipped += 1;
    }
  }

  coverage(store: ContentStore, root: string): ScannerCoverage[] {
    return this.#counts.map(({ scanner, files, checked, skipped }) => {
      const { id, name, version } = scanner;
      const run = RunSchema.safeParse(store.getResult(runKey(scanner, root))).data;
      const isDone = checked + skipped === files;
      return {
        id,
        name,
        version,
        files,
        checked,
        skipped,
        problem: isDone ? null : (run?.problem ?? null),
      };
    });
  }
}
