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
  /** What to know about the text of a document, as a sentence. Any other file has none. */
  document?: string | undefined;
}

/**
 * A project as Linie's tools show it to a model: only what Linie's store holds
 * about one snapshot. Nothing here reaches the disk or the network, and a path
 * from a model only selects one of these files.
 */
export interface ResearchProject {
  /** Every file, the most important first. */
  files: readonly ResearchFile[];
  /** The text of a file, or null when it has none. That of a document only after `open`. */
  read(path: string): string | null;
  /** Read the documents among these files, which takes a while. */
  open?(paths: readonly string[]): Promise<void>;
  /** Open findings, of the fixed checks and of models. */
  findings: readonly Finding[];
  /** Files of the project that a file imports, and that import it. */
  links(path: string): { imports: readonly string[]; importedBy: readonly string[] };
  reference: Reference | null;
}

/**
 * Files a person attached to a conversation, such as logs. They are as hostile
 * as the project's files. A name from a model only selects one of them.
 */
export interface AttachedFiles {
  /** Each by its name, which is its path. */
  files: readonly ResearchFile[];
  read(name: string): string | null;
  /** What Linie knows about one, line by line. */
  describe(name: string): string[];
}

/** Lines as a model sees them, numbered from 1. */
export function linesOf(text: string): string[] {
  return text.split(/\r\n|\n|\r/);
}
