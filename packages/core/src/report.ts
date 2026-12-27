import { type CorpusSource, holdsPackages } from './corpus.ts';

export const REPORT_FORMATS = ['md', 'html', 'pdf', 'docx', 'json', 'sarif'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

/** The kinds of report about a scan. To add one, describe it below and build it in the engine. */
export const REPORT_TYPES = ['summary', 'architecture', 'threats', 'tasks'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export interface ReportKind {
  name: string;
  /** Whom it is for and what is in it, in a sentence. */
  what: string;
  formats: readonly ReportFormat[];
  /** What to call a file with it. */
  fileName: string;
  /** Made from what a model said about the project as a whole, so it is empty before that. */
  needsAssessment: boolean;
}

const DOCUMENT = ['html', 'pdf', 'docx', 'md', 'json'] as const;

export const REPORT_KINDS: Record<ReportType, ReportKind> = {
  summary: {
    name: 'Security report',
    what: 'For people: what was found, what changed, and what was not checked.',
    formats: [...DOCUMENT, 'sarif'],
    fileName: 'linie-report',
    needsAssessment: false,
  },
  architecture: {
    name: 'Architecture',
    what: 'For people: the parts of the project, where data comes in, and where it goes.',
    formats: DOCUMENT,
    fileName: 'linie-architecture',
    needsAssessment: true,
  },
  threats: {
    name: 'Threat model',
    what: 'For people: who could attack the project and how, and what the code shows about it.',
    formats: DOCUMENT,
    fileName: 'linie-threat-model',
    needsAssessment: true,
  },
  tasks: {
    name: 'Work list',
    what: 'For an AI agent, or a person, who fixes the findings and writes down what came of each. Linie can read the answers.',
    // Only what Linie can read back.
    formats: ['md', 'json'],
    fileName: 'linie-work-list',
    needsAssessment: false,
  },
};

/** Linie does not assess packages as a whole: each is a project of its own. */
export function reportTypesFor(source: CorpusSource): ReportType[] {
  return REPORT_TYPES.filter(
    (type) => !(REPORT_KINDS[type].needsAssessment && holdsPackages(source)),
  );
}
