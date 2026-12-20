import { z } from 'zod';
import { HashSchema } from './corpus.ts';
import { SeveritySchema } from './finding.ts';

/**
 * An investigation: a conversation with a model about one project, with files
 * the person attached. The model reads the project and the attachments with
 * Linie's tools (decision 0011). Everything a model wrote is untrusted text.
 */

export const INVESTIGATION_LIMITS = {
  /** Files or archives a person picked. */
  attachments: 20,
  /** All attached files together, unpacked. */
  totalBytes: 200 * 1024 * 1024,
  /** One attached file, or one file in an attached archive. */
  fileBytes: 50 * 1024 * 1024,
  /** Files in one attached archive. */
  archiveFiles: 1_000,
  messageChars: 32_768,
  titleChars: 120,
  /** What the model thought in one turn, kept to show again. More is not shown. */
  thoughtChars: 100_000,
} as const;

/** Gezel's conversation ids are the same shape, so an investigation's id can be one. */
export const InvestigationIdSchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);

/** The parts of a remediation report, in the order they are shown. */
export const REMEDIATION_SECTIONS = [
  'summary',
  'what-happened',
  'root-cause',
  'impact',
  'remediation',
  'verification',
  'open-questions',
] as const;
export const RemediationSectionNameSchema = z.enum(REMEDIATION_SECTIONS);
export type RemediationSectionName = z.infer<typeof RemediationSectionNameSchema>;

/** What each part of a remediation report is called, in the app and in a saved report. */
export const REMEDIATION_SECTION_TITLES: Record<RemediationSectionName, string> = {
  summary: 'In short',
  'what-happened': 'What happened',
  'root-cause': 'Why it could happen',
  impact: 'What it affects',
  remediation: 'What to change',
  verification: 'How to check the fix',
  'open-questions': 'What is still open',
};

/** A line that a report points at, in the project or in an attached file. Linie found it there. */
export const InvestigationCitationSchema = z.strictObject({
  path: z.string(),
  line: z.number().int().min(1),
  /** The line, shortened. Untrusted text. */
  code: z.string(),
  /** In an attached file, not in the project. */
  attached: z.boolean(),
});
export type InvestigationCitation = z.infer<typeof InvestigationCitationSchema>;

export const RemediationSectionSchema = z.strictObject({
  name: RemediationSectionNameSchema,
  /** The model's words. Untrusted text. */
  text: z.string(),
  cites: z.array(InvestigationCitationSchema),
});
export type RemediationSection = z.infer<typeof RemediationSectionSchema>;

/** What Linie noticed in an attached file. */
export const AttachmentWarningSchema = z.enum(['holds-secrets', 'addresses-reviewer']);
export type AttachmentWarning = z.infer<typeof AttachmentWarningSchema>;

export const AttachmentSchema = z.strictObject({
  id: z.string().min(1),
  /** The file's name, or its path in the archive it came in. Untrusted text. */
  name: z.string(),
  /** The name of the archive it came in. */
  archive: z.string().nullable(),
  /** Null when it was refused. */
  hash: HashSchema.nullable(),
  bytes: z.number().int().min(0),
  lines: z.number().int().min(0).nullable(),
  /** Why it was not attached. Null when it was. */
  refused: z.string().nullable(),
  warnings: z.array(AttachmentWarningSchema),
  attachedAt: z.number(),
});
export type Attachment = z.infer<typeof AttachmentSchema>;

/** One tool call of the model. */
export const StepSchema = z.strictObject({
  callId: z.string(),
  tool: z.string(),
  /** The arguments as the model wrote them, as JSON, shortened. Untrusted text. */
  input: z.string(),
  /** What it did, in a line. It may quote untrusted text. */
  summary: z.string(),
  state: z.enum(['running', 'done', 'failed']),
  durationMs: z.number().nullable(),
  /** Characters of result the model got. Null while it runs. */
  resultChars: z.number().int().min(0).nullable(),
  /** Gezel cut the result to fit the model's window. */
  cut: z.boolean(),
  /** Why it failed, as the tool told the model. Null unless it failed. It may quote the call. */
  error: z.string().nullable().default(null),
});
export type Step = z.infer<typeof StepSchema>;

const TOOL_NAMES = new Map([
  ['list_files', 'Listed files'],
  ['grep', 'Searched'],
  ['read_lines', 'Read files'],
  ['file_info', 'Looked up files'],
  ['list_findings', 'Listed findings'],
  ['search_reference', 'Searched the reference'],
  ['read_reference', 'Read the reference'],
  ['note', 'Took notes'],
  ['log_issue', 'Logged problems'],
  ['write_report', 'Wrote the report'],
  ['finish', 'Finished'],
]);

/** What calls of one of Linie's tools did, in a word or two and without arguments. */
export function toolName(tool: string): string | null {
  return TOOL_NAMES.get(tool) ?? null;
}

/** A problem the model logged, and what came of it. */
export const IssueSchema = z.strictObject({
  path: z.string(),
  line: z.number().int().min(1),
  title: z.string(),
  severity: SeveritySchema,
  category: z.string(),
  attack: z.string(),
  /**
   * `added` to the findings after a second look; `known` among them already;
   * `not-shown` by the code to a second look; `unanswered` when the second
   * look got no usable answer.
   */
  outcome: z.enum(['added', 'known', 'not-shown', 'unanswered']),
  /** The finding it became or matched. */
  fingerprint: z.string().nullable(),
});
export type Issue = z.infer<typeof IssueSchema>;

/** What came of a problem a model logged, in a few words. */
export const ISSUE_OUTCOMES: Record<Issue['outcome'], string> = {
  added: 'Added to the findings after a second look',
  known: 'Already among the findings',
  'not-shown': 'Not shown by the code to a second look',
  unanswered: 'The second look gave no answer',
};

export const InvestigationNoteSchema = z.strictObject({
  text: z.string(),
  paths: z.array(z.string()),
});
export type InvestigationNote = z.infer<typeof InvestigationNoteSchema>;

/** How Gezel fitted a turn into the model's window, for whoever wants to see the machinery. */
export const TurnWindowSchema = z.strictObject({
  contextWindow: z.number().int(),
  maxOutputTokens: z.number().int().nullable(),
  /** How much of each tool's description the model was shown. */
  toolListing: z.enum(['full', 'compact', 'core']),
  history: z.strictObject({
    kept: z.number().int(),
    trimmed: z.number().int(),
    condensed: z.number().int(),
  }),
  /** Of the window, at the last count. */
  usedTokens: z.number().int().nullable(),
});
export type TurnWindow = z.infer<typeof TurnWindowSchema>;

/**
 * A piece of a turn, in the order it came: words of the answer, what the model
 * thought before them, or tool calls, by their call ids.
 */
export const TurnPartSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('text'), text: z.string() }),
  z.strictObject({ kind: z.literal('reasoning'), text: z.string() }),
  z.strictObject({ kind: z.literal('steps'), callIds: z.array(z.string()) }),
]);
export type TurnPart = z.infer<typeof TurnPartSchema>;

export const InvestigationTurnSchema = z.strictObject({
  id: z.string().min(1),
  /** The person's words. */
  question: z.string(),
  /** Ids of the files attached with this message. */
  attachments: z.array(z.string()),
  /** The model's words. Untrusted text. */
  answer: z.string(),
  status: z.enum(['answering', 'done', 'stopped', 'error']),
  error: z.string().nullable(),
  steps: z.array(StepSchema),
  /**
   * The answer, what the model thought and its tool calls, in the order they
   * came. Untrusted text. Turns stored before Linie kept it have none.
   */
  parts: z.array(TurnPartSchema).default([]),
  issues: z.array(IssueSchema),
  notes: z.array(InvestigationNoteSchema),
  /** Sections of the report this turn wrote. */
  sections: z.array(RemediationSectionNameSchema),
  finish: z.enum(['stop', 'length', 'cancelled', 'tool_limit', 'end_turn']).nullable(),
  tokens: z
    .strictObject({ prompt: z.number().nullable(), answer: z.number().nullable() })
    .nullable(),
  window: TurnWindowSchema.nullable(),
  model: z.string(),
  /** The snapshot the model looked at. */
  snapshotId: z.number().int(),
  startedAt: z.number(),
  endedAt: z.number().nullable(),
});
export type InvestigationTurn = z.infer<typeof InvestigationTurnSchema>;

/** What a conversation was started about. */
export const InvestigationAboutSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('finding'),
    fingerprint: z.string().min(1).max(64),
    path: z.string(),
    line: z.number().int().min(1),
    title: z.string(),
  }),
  z.strictObject({ kind: z.literal('file'), path: z.string() }),
]);
export type InvestigationAbout = z.infer<typeof InvestigationAboutSchema>;

export const InvestigationReportSchema = z.strictObject({
  model: z.string(),
  writtenAt: z.number(),
  sections: z.array(RemediationSectionSchema),
});
export type InvestigationReport = z.infer<typeof InvestigationReportSchema>;

export const InvestigationSchema = z.strictObject({
  id: InvestigationIdSchema,
  corpusId: z.string(),
  title: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  about: InvestigationAboutSchema.nullable(),
  attachments: z.array(AttachmentSchema),
  turns: z.array(InvestigationTurnSchema),
  /** Every note the model took, in order. */
  notes: z.array(InvestigationNoteSchema),
  report: InvestigationReportSchema.nullable(),
});
export type Investigation = z.infer<typeof InvestigationSchema>;

export const InvestigationSummarySchema = z.strictObject({
  id: InvestigationIdSchema,
  corpusId: z.string(),
  title: z.string(),
  updatedAt: z.number(),
  turns: z.number().int().min(0),
});
export type InvestigationSummary = z.infer<typeof InvestigationSummarySchema>;

/**
 * The phase of a turn whose question waits while the model answers what a
 * review of the project asked before. Linie's own; the other phases are Gezel's.
 */
export const REVIEW_BUSY_PHASE = 'review-busy';

/** What happens in an investigation while a turn runs, as the app tells the UI. */
export type InvestigationEvent =
  /** A turn started or ended: the whole turn, as it stands. */
  | { type: 'turn'; turn: InvestigationTurn }
  /** More of the answer. */
  | { type: 'text'; turnId: string; text: string }
  /** More of what the model thinks, apart from the answer. */
  | { type: 'reasoning'; turnId: string; text: string }
  /** A step started or ended. A step with the same `callId` replaces the earlier one. */
  | { type: 'step'; turnId: string; step: Step }
  | { type: 'window'; turnId: string; window: TurnWindow }
  | { type: 'progress'; turnId: string; phase: string; outputTokens: number | null }
  /** Attachments, notes, the title or the report changed: load it again. */
  | { type: 'changed' };

/** What a conversation is started about: a finding, by its fingerprint, or a file. */
export const InvestigationStartSchema = z.union([
  z.strictObject({ finding: z.string().min(1).max(64) }),
  z.strictObject({ path: z.string().min(1).max(8192) }),
]);
export type InvestigationStart = z.infer<typeof InvestigationStartSchema>;

/** The kinds of file a remediation report is saved as. */
export const INVESTIGATION_REPORT_FORMATS = ['md', 'html', 'pdf', 'docx', 'json'] as const;
export type InvestigationReportFormat = (typeof INVESTIGATION_REPORT_FORMATS)[number];

/** A file dropped on the page, as a browser's `File`. Only the app can tell where it is. */
export interface DroppedFile {
  readonly name: string;
}

/** The trace of an investigation, as saved for someone who studies how the tools were used. */
export interface InvestigationTrace {
  investigation: string;
  savedAt: string;
  turns: (Pick<
    InvestigationTurn,
    'id' | 'model' | 'status' | 'finish' | 'tokens' | 'window' | 'startedAt' | 'endedAt'
  > & { steps: Step[] })[];
}
