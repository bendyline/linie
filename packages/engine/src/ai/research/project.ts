import type { Capability, Finding, Place } from '@bendyline/linie';
import type { Reference } from '../reference.ts';

/** What a model noted about a file when it read it alone. Its words, so untrusted. */
export interface FileNotes {
  purpose: string | null;
  untrustedInput: string | null;
  assumes: string | null;
  passesOn: string | null;
}

export interface ResearchFile {
  path: string;
  /** Content hash. */
  hash: string;
  place: Place;
  /** Why its text cannot be read, or null when it can. */
  unreadable: string | null;
  lines: number | null;
  capabilities: readonly Capability[];
  notes: FileNotes | null;
}

/**
 * A project as Linie's tools show it to a model: only what Linie's store holds
 * about one snapshot. Nothing here reaches the disk or the network, and a path
 * from a model only selects one of these files.
 */
export interface ResearchProject {
  /** Every file, the most important first. */
  files: readonly ResearchFile[];
  /** The text of a file, or null when it has none. */
  read(path: string): string | null;
  /** Open findings, of the fixed checks and of models. */
  findings: readonly Finding[];
  /** Files of the project that a file imports, and that import it. */
  links(path: string): { imports: readonly string[]; importedBy: readonly string[] };
  reference: Reference | null;
}

/** Lines as a model sees them, numbered from 1. */
export function linesOf(text: string): string[] {
  return text.split(/\r\n|\n|\r/);
}
