import { z } from 'zod';

/**
 * Scanners of others that Linie can use. The user adds each one, Linie downloads the version it
 * knows, and it runs in the sandbox of the operating system (decision 0016).
 */
export const SCANNERS = ['gitleaks'] as const;
export const ScannerIdSchema = z.enum(SCANNERS);
export type ScannerId = z.infer<typeof ScannerIdSchema>;

/** A scanner that the user can add, and how it stands. */
export interface ScannerState {
  id: ScannerId;
  name: string;
  version: string;
  /** What it does, as a sentence. */
  what: string;
  /** Where it comes from, such as `github.com/gitleaks/gitleaks`. */
  origin: string;
  license: string;
  /** Null where it cannot run. */
  downloadBytes: number | null;
  /** When the user added it, or null when they did not. */
  since: number | null;
  /** Why it cannot run now. A sentence without its full stop. */
  problem: string | null;
}

/** How far a scanner of others got with the files of a snapshot. */
export interface ScannerCoverage {
  id: ScannerId;
  name: string;
  version: string;
  /** Files it can be given: those that Linie's own checks could read. */
  files: number;
  checked: number;
  /** It left them out, or had to be stopped on them. Not tried again. */
  skipped: number;
  /** Why it did not run on the rest. A sentence without its full stop. */
  problem: string | null;
}
