import { z } from 'zod';
import { HashSchema } from './corpus.ts';
import { FileFindingSchema, SeveritySchema } from './finding.ts';

/** The parts of a report that a model writes, in the order they are shown. */
export const REPORT_SECTIONS = [
  'summary',
  'architecture',
  'trust-boundaries',
  'findings',
  'next-steps',
] as const;
export const ReportSectionNameSchema = z.enum(REPORT_SECTIONS);
export type ReportSectionName = z.infer<typeof ReportSectionNameSchema>;

/** A line of code a report points at. Linie found it in the file, so it is there. */
export const CitationSchema = z.strictObject({
  path: z.string(),
  line: z.number().int().min(1),
  /** The line, shortened. Untrusted text. */
  code: z.string(),
});
export type Citation = z.infer<typeof CitationSchema>;

export const ReportSectionSchema = z.strictObject({
  name: ReportSectionNameSchema,
  /** The model's words. Untrusted text, to be shown as such. */
  text: z.string(),
  cites: z.array(CitationSchema),
});
export type ReportSection = z.infer<typeof ReportSectionSchema>;

/**
 * What a model concluded about a project as a whole. Every path in it was
 * checked to exist. The words are the model's, so treat them as untrusted.
 */
export const AssessmentSchema = z.strictObject({
  model: z.string(),
  /** Hash of the snapshot it is about. */
  root: z.string(),
  finishedAt: z.number().int(),
  /** Files a model had read before, out of those worth reading. Few means a shaky assessment. */
  basis: z.strictObject({ reviewed: z.number().int(), eligible: z.number().int() }),
  overview: z.strictObject({
    summary: z.string(),
    components: z.array(
      z.strictObject({ name: z.string(), purpose: z.string(), paths: z.array(z.string()) }),
    ),
    entryPoints: z.array(z.strictObject({ path: z.string(), description: z.string() })),
  }),
  dataFlows: z.array(
    z.strictObject({
      data: z.string(),
      from: z.string(),
      to: z.string(),
      paths: z.array(z.string()),
      crossesTrustBoundary: z.boolean(),
    }),
  ),
  access: z.strictObject({
    summary: z.string(),
    mechanisms: z.array(z.strictObject({ path: z.string(), description: z.string() })),
  }),
  threats: z.array(
    z.strictObject({
      title: z.string(),
      attacker: z.string(),
      scenario: z.string(),
      severity: SeveritySchema,
      paths: z.array(z.string()),
      /** What looking at the code showed. */
      outcome: z.enum(['confirmed', 'not found in the code', 'could not be checked']),
    }),
  ),
  /** Problems confirmed while investigating the threats. */
  findings: z.array(FileFindingSchema.extend({ path: z.string(), file: HashSchema })),
  /**
   * Claims that did not hold up: the quotation was not there, or a second look found the problem
   * handled or a guess. Counted, never hidden, as for the review of single files.
   */
  setAside: z
    .array(
      z.strictObject({
        path: z.string(),
        line: z.number().int().min(1),
        rule: z.string(),
        /** Untrusted text. */
        title: z.string(),
        why: z.string(),
      }),
    )
    .default([]),
  /** Steps that gave no usable answer. */
  failedSteps: z.array(z.string()),
  /** What a model wrote about the project after it looked around with Linie's tools. */
  report: z.array(ReportSectionSchema).default([]),
  /** What the model did with the tools, so that a reader can judge the report. Null without them. */
  research: z
    .strictObject({
      /** Turns in which the model used tools. */
      turns: z.number().int().min(0),
      /** Tool calls in all of them. */
      calls: z.number().int().min(0),
      /** Calls that Linie refused, such as a path that is not there or a quotation it did not find. */
      failedCalls: z.number().int().min(0).default(0),
      /** Files the model read, in the order it first read them. */
      read: z.array(z.string()),
    })
    .nullable()
    .default(null),
});
export type Assessment = z.infer<typeof AssessmentSchema>;
