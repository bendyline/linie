import { z } from 'zod';
import { type Finding, FindingSchema, isFromModel } from './finding.ts';

/** Written in every work list, so that Linie knows what it reads. */
export const WORK_LIST_FORMAT = 'linie-work-list/1';

export const WORK_LIST_LIMITS = {
  /** More than this is a project of its own. The rest is counted, and comes in the next list. */
  tasks: 100,
  noteChars: 2000,
  byChars: 100,
  fileBytes: 5_000_000,
} as const;

/** What can come of a task. One that nobody got to stays `open`, which is no answer. */
export const ANSWER_OUTCOMES = ['fixed', 'not-a-problem', 'needs-a-person'] as const;
export const AnswerOutcomeSchema = z.enum(ANSWER_OUTCOMES);
export type AnswerOutcome = z.infer<typeof AnswerOutcomeSchema>;

export const OUTCOME_NAMES: Record<AnswerOutcome, string> = {
  fixed: 'Fixed',
  'not-a-problem': 'Not a problem',
  'needs-a-person': 'Needs a person',
};

/** A finding as a work list handed it out. The code may have changed since, and the finding with it. */
export const HandedOutSchema = FindingSchema.pick({
  fingerprint: true,
  rule: true,
  severity: true,
  title: true,
  path: true,
  line: true,
  where: true,
  analyzer: true,
  file: true,
});
export type HandedOut = z.infer<typeof HandedOutSchema>;

/**
 * What whoever worked on a finding says about it. It is a claim and no more: it never hides or
 * changes a finding. Note and name are untrusted text.
 */
export const AnswerSchema = z.strictObject({
  outcome: AnswerOutcomeSchema,
  note: z.string().max(WORK_LIST_LIMITS.noteChars),
  /** Who answered, as they call themselves, or null when they did not say. */
  by: z.string().min(1).max(WORK_LIST_LIMITS.byChars).nullable(),
  finding: HandedOutSchema,
});
export type Answer = z.infer<typeof AnswerSchema>;

/** What Linie itself knows about a finding that somebody answered. */
export type AnswerStanding =
  /** The latest scan still finds it. */
  | 'found'
  /** The same, and the user dismissed it. */
  | 'dismissed'
  /** What found it has looked again, and does not find it. */
  | 'gone'
  /** It is not found, but what found it has not looked again. So nobody knows. */
  | 'unchecked';

export interface AnswerNow extends Answer {
  standing: AnswerStanding;
  /** Whether the file is another than when the list was written, or is gone. */
  fileChanged: boolean;
}

/** An answer that the user told Linie to keep. */
export interface KeptAnswer extends AnswerNow {
  keptAt: number;
}

/** What Linie read from a work list that somebody filled in. Nothing of it is kept yet. */
export interface FilledInList {
  /** The id of the work list. */
  list: string;
  /** When Linie wrote the list. */
  writtenAt: number;
  answers: AnswerNow[];
  /** Tasks that nobody answered. */
  open: number;
  /** What could not be used, and why, as sentences. They quote the file, so they are untrusted. */
  problems: string[];
}

/** What came of an answer, as far as Linie can tell. It never takes the answer's word for it. */
export function describeStanding({ outcome, finding, standing, fileChanged }: AnswerNow): string {
  const byModel = isFromModel(finding);
  switch (standing) {
    case 'dismissed':
      return 'You dismissed it.';
    case 'found':
      if (outcome !== 'fixed') return 'Linie still finds it.';
      return fileChanged
        ? 'Linie still finds it, although the file changed.'
        : 'The last scan still found it. The file had not changed by then, so scan again if it has now.';
    case 'gone':
      if (!byModel && !fileChanged) {
        return 'Linie no longer finds it, but the file has not changed. Its checks have.';
      }
      return byModel
        ? 'A model looked again and did not report it. Models miss things, so this is no proof.'
        : 'Linie looked again and no longer finds it.';
    case 'unchecked':
      if (!fileChanged) return 'Not checked yet: Linie has not looked again. Scan to find out.';
      return byModel
        ? 'Not checked yet: the file changed or moved, and no model has read it since.'
        : 'Not checked yet: the file changed or moved, and what found this has not looked since.';
  }
}

/** Keep of a finding what a work list has to remember about it. */
export function handedOut(finding: Finding): HandedOut {
  const { fingerprint, rule, severity, title, path, line, where, analyzer, file } = finding;
  return {
    ...{ fingerprint, rule, severity, title, path, line, analyzer, file },
    ...(where === undefined ? {} : { where }),
  };
}
