import { type Capability, type Place, severityRank } from '@bendyline/linie';
import type { FileAnalysis } from '../analyzers/analyze-content.ts';
import { type FileKind, isExecutable } from '../analyzers/file-kind.ts';

export interface Candidate {
  path: string;
  kind: FileKind;
  place: Place;
  analysis: Extract<FileAnalysis, { status: 'analyzed' }>;
  /** Added or modified in the latest snapshot. */
  changed: boolean;
  /** Its own text says that something in it is not secure. */
  admits?: boolean | undefined;
}

/** How much each ability makes a file worth reading. */
const CAPABILITY_WEIGHT: Record<Capability, number> = {
  credentials: 4,
  process: 3,
  'dynamic-code': 3,
  deserialization: 3,
  authentication: 3,
  network: 2,
  'native-code': 2,
  cryptography: 1,
  filesystem: 1,
  environment: 1,
};
const PLACE_WEIGHT: Record<Place, number> = { source: 1, vendored: 0.5, generated: 0.1, test: 0.1 };
const FINDING_WEIGHT = [0, 1, 3, 6, 8];
/** Names that often sit where outside data enters, or where access is decided. */
const ENTRY_NAME =
  /(^|[/._-])(auth|login|session|token|password|permission|admin|api|route|router|server|handler|controller|webhook|upload|proxy|middleware|gateway|crypto|security|main|index|app)s?([/._-]|$)/i;

/** Whether a model should read this kind of file at all. */
export function isReviewable(kind: FileKind): boolean {
  return isExecutable(kind) && kind !== 'scanner-config' && kind !== 'git-hook';
}

/**
 * How useful it is to review a file soon, for the time it takes. The weights
 * are a first guess; the benchmark is there to improve them.
 */
export function reviewPriority({ path, place, analysis, changed, admits }: Candidate): number {
  let value = 1;
  if (admits) value += 4;
  if (changed) value += 4;
  if (ENTRY_NAME.test(path)) value += 2;
  for (const capability of analysis.capabilities) value += CAPABILITY_WEIGHT[capability];
  const severities = analysis.findings.map((finding) => severityRank(finding.severity));
  value += FINDING_WEIGHT[Math.max(0, ...severities)] as number;

  // Time grows with length. The square root keeps long, important files from sinking.
  const cost = Math.sqrt(1 + analysis.lines / 200);
  return (value * PLACE_WEIGHT[place]) / cost;
}
