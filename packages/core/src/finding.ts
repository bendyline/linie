import { z } from 'zod';
import { HashSchema } from './corpus.ts';

export const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'] as const;
export const SeveritySchema = z.enum(SEVERITIES);
export type Severity = z.infer<typeof SeveritySchema>;

export const ConfidenceSchema = z.enum(['low', 'medium', 'high']);
export type Confidence = z.infer<typeof ConfidenceSchema>;

/** What an analyzer found in one file's content. It does not know the file's path. */
export const FileFindingSchema = z.strictObject({
  /** Such as `unicode/bidi-control`. */
  rule: z.string().min(1),
  severity: SeveritySchema,
  /** How likely it is that this is a real problem and not a false alarm. */
  confidence: ConfidenceSchema,
  title: z.string().min(1),
  /** What it means and what to check. */
  detail: z.string(),
  cwe: z.string().nullable(),
  /** In a document, the line in the text that Linie read from it. */
  line: z.number().int().min(1),
  /** Further lines with the same weakness, when it takes more than one. `detail` names them too. */
  alsoAt: z.array(z.number().int().min(1)).min(1).optional(),
  /** Only in a document: the place as a person would name it, such as `Slide 3`. Untrusted text. */
  where: z.string().min(1).optional(),
  /** Quoted from the file, shortened, with secrets masked. Untrusted text. */
  evidence: z.string(),
  /**
   * A hash of what is around it, to tell it from other places that read the same. Absent when what
   * found it knows nothing about that.
   */
  around: z.string().min(1).max(64).optional(),
});
export type FileFinding = z.infer<typeof FileFindingSchema>;

/**
 * What part a file plays. Reports show the project's own source first. Malware can
 * hide anywhere, so the other places are listed too, never dropped.
 */
export const PLACES = ['source', 'test', 'vendored', 'generated'] as const;
export const PlaceSchema = z.enum(PLACES);
export type Place = z.infer<typeof PlaceSchema>;

export const TriageSchema = z.strictObject({
  state: z.enum(['accepted', 'false-positive']),
  note: z.string(),
  decidedAt: z.number().int(),
});
export type Triage = z.infer<typeof TriageSchema>;

/**
 * A line that may already prevent what a finding is about. Linie looked it up, so it is really
 * there. That it prevents anything is only what a model thinks.
 */
export const PreventerSchema = z.strictObject({
  path: z.string(),
  line: z.number().int().min(1),
  /** Quoted from the file, shortened. Untrusted text. */
  code: z.string(),
});
export type Preventer = z.infer<typeof PreventerSchema>;

/** A finding at a place in a snapshot. */
export const FindingSchema = FileFindingSchema.omit({ around: true }).extend({
  /** Stays the same while the finding moves together with the lines around it. */
  fingerprint: z.string().min(1),
  analyzer: z.string().min(1),
  path: z.string(),
  file: HashSchema,
  place: PlaceSchema,
  /** Only on what a model found in a single file, after it saw the files around it. */
  perhapsPreventedBy: PreventerSchema.nullable(),
  /** The user's decision about it, if any. */
  triage: TriageSchema.nullable(),
});
export type Finding = z.infer<typeof FindingSchema>;

/** What code can do. Used to rank files and to spot new abilities in a new version. */
export const CAPABILITIES = [
  'network',
  'process',
  'filesystem',
  'environment',
  'credentials',
  'dynamic-code',
  'cryptography',
  'deserialization',
  'authentication',
  'native-code',
] as const;
export const CapabilitySchema = z.enum(CAPABILITIES);
export type Capability = z.infer<typeof CapabilitySchema>;

/** How many files each kind of check covered. */
export const CoverageSchema = z.strictObject({
  files: z.number().int(),
  analyzed: z.number().int(),
  /** Among those analyzed: Office and PDF files, of which only the text was. */
  documents: z.number().int(),
  /** Among the documents: those with parts that Linie could not read, such as pictures. */
  partlyRead: z.number().int(),
  /** Not text, so the text checks do not apply. */
  binary: z.number().int(),
  tooLarge: z.number().int(),
  /** Changed or vanished during the scan, or the analyzer failed. */
  failed: z.number().int(),
  /** No result yet. Never treat these as clean. */
  pending: z.number().int(),
});
export type Coverage = z.infer<typeof CoverageSchema>;

/**
 * Where a finding is, for people to read: `src/app.js:12`, or `plan.pptx:57 (Slide 3)`. Holds a path
 * and names from a document, so it is untrusted text.
 */
export function locationOf({
  path,
  line,
  where,
}: Pick<Finding, 'path' | 'line' | 'where'>): string {
  return `${path}:${line}${where === undefined ? '' : ` (${where})`}`;
}

/** Whether a model wrote the words of a finding. They are untrusted then, and unconfirmed. */
export function isFromModel({ rule }: Pick<FileFinding, 'rule'>): boolean {
  return rule.startsWith('ai/');
}

export function severityRank(severity: Severity): number {
  return SEVERITIES.indexOf(severity);
}
