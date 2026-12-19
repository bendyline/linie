import { z } from 'zod';
import { HashSchema } from './corpus.ts';
import { FileFindingSchema, SeveritySchema } from './finding.ts';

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
  /** Steps that gave no usable answer. */
  failedSteps: z.array(z.string()),
});
export type Assessment = z.infer<typeof AssessmentSchema>;
