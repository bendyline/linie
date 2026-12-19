import type { Severity } from './finding.ts';

/** What a search found, the best first. Only the first few of each kind. */
export interface SearchResults {
  corpora: CorpusHit[];
  findings: FindingHit[];
  files: FileHit[];
  /** How many there are of each kind, with the ones that were left out. */
  totals: { corpora: number; findings: number; files: number };
}

export interface CorpusHit {
  corpusId: string;
  name: string;
}

export interface FileHit extends CorpusHit {
  path: string;
}

export interface FindingHit extends FileHit {
  fingerprint: string;
  title: string;
  severity: Severity;
  line: number;
}
