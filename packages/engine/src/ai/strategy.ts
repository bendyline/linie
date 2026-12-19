import { hash } from 'node:crypto';
import { z } from 'zod';

/**
 * How Linie puts questions to a model: how much it shows at once, how often it
 * asks, and which steps it takes. People use the default. The benchmark tries
 * others, and a better one becomes the default.
 */
export const ASSESS_STEPS = ['overview', 'dataFlows', 'access'] as const;
export type AssessStep = (typeof ASSESS_STEPS)[number];

const ReviewSchema = z.strictObject({
  /** Characters of a file in one question. 20,000 are about 6,000 tokens, which fits every model. */
  partChars: z.int().min(2_000).max(400_000).default(20_000),
  /** Whether each concern has to survive a second question. */
  secondLook: z.enum(['on', 'off']).default('on'),
  /**
   * What to note about a file for later questions. `contracts` adds what it relies on others to
   * have checked, and what it passes on unchecked.
   */
  notes: z.enum(['short', 'contracts']).default('short'),
});

const ProjectSchema = z.strictObject({
  /** What to find out before listing threats. */
  steps: z.array(z.enum(ASSESS_STEPS)).default([...ASSESS_STEPS]),
  /** Room for what one question shows, in characters. 26,000 are about 8,000 tokens. */
  materialChars: z.int().min(4_000).max(400_000).default(26_000),
  /** Threats to look into, worst first. */
  maxThreats: z.int().min(1).max(50).default(8),
  /** Tell which files import each other, and show the neighbors of a threat's files. */
  links: z.boolean().default(false),
  /** Check what files rely on against the code that calls them. Needs `contracts` notes. */
  checkAssumptions: z.boolean().default(false),
});

/** Every part has a default, so a strategy needs to name only what it changes. */
export const StrategySchema = z.strictObject({
  /** Whether a model that can think before it answers may do so. Slow. */
  thinking: z.enum(['off', 'model-default']).default('off'),
  /**
   * Room for the answer of a second look. One that is cut off confirms nothing, right or not. At
   * 400, answers about several files were.
   */
  secondLookTokens: z.int().min(100).max(8_000).default(1_200),
  review: ReviewSchema.prefault({}),
  project: ProjectSchema.prefault({}),
});
export type Strategy = z.infer<typeof StrategySchema>;
export type StrategyChanges = z.input<typeof StrategySchema>;

export const DEFAULT_STRATEGY: Strategy = StrategySchema.parse({});

/**
 * A version for answers, from everything that shapes them. Settings count only
 * when they differ from the default, so a new setting makes no stored answer old.
 */
export function versionOf(parts: readonly unknown[], settings: object, defaults: object): string {
  const standard = new Map(Object.entries(defaults));
  const changed = Object.entries(settings).filter(
    ([name, value]) => JSON.stringify(value) !== JSON.stringify(standard.get(name)),
  );
  const shape = changed.length > 0 ? [...parts, changed] : parts;
  return hash('sha256', JSON.stringify(shape)).slice(0, 12);
}
