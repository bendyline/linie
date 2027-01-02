import { hash } from 'node:crypto';
import { modelLabel } from '@bendyline/linie';
import { z } from 'zod';
import { PROBE_IDS } from './probes/catalog.ts';

/**
 * How Linie puts questions to a model: how much it shows at once, how often it
 * asks, and which steps it takes. People use the default, or what suits their
 * model better. The benchmark tries others, and a better one becomes the default.
 */
export const ASSESS_STEPS = ['overview', 'dataFlows', 'access'] as const;
export type AssessStep = (typeof ASSESS_STEPS)[number];

/**
 * Tools that a strategy may leave out, to find out what each is worth. A model
 * that looks into a threat can always log an issue and finish. With
 * `write_report`, it also writes a report at the end.
 */
export const OPTIONAL_TOOLS = [
  'list_files',
  'grep',
  'read_lines',
  'file_info',
  'list_findings',
  'search_reference',
  'read_reference',
  'note',
  'write_report',
] as const;
export type OptionalTool = (typeof OPTIONAL_TOOLS)[number];

const ReviewSchema = z.strictObject({
  /** Characters of a file in one question. 20,000 are about 6,000 tokens, which fits every model. */
  partChars: z.int().min(2_000).max(400_000).default(20_000),
  /** Look for everything at once, or go through a file once for each family of flaws. */
  passes: z.enum(['one', 'by-kind']).default('one'),
  /** Whether each concern has to survive a second question. */
  secondLook: z.enum(['on', 'off']).default('on'),
  /**
   * What to note about a file for later questions. `contracts` adds what it relies on others to
   * have checked, and what it passes on unchecked.
   */
  notes: z.enum(['short', 'contracts']).default('short'),
  /**
   * How a model says that a file tries to influence its reviewer. `flagged` is a yes or no about the
   * file. `quoted` wants the text, and without one that is in the file there is no finding.
   */
  steering: z.enum(['flagged', 'quoted']).default('flagged'),
  /**
   * Kinds of flaws to ask about once more, each at the places in the file where it can be. Linie
   * finds the places, and the model has to answer for every one of them.
   */
  probes: z.array(z.enum(PROBE_IDS)).default([]),
});

const ProjectSchema = z.strictObject({
  /** What to find out before listing threats. */
  steps: z.array(z.enum(ASSESS_STEPS)).default([...ASSESS_STEPS]),
  /** Room for what one question shows, in characters. 26,000 are about 8,000 tokens. */
  materialChars: z.int().min(4_000).max(400_000).default(26_000),
  /**
   * Review files together with those they import, in groups of at most this many characters. 0 for
   * not at all.
   */
  bundleChars: z.int().min(0).max(400_000).default(0),
  /** Whether to think of threats, and look for each. */
  threats: z.boolean().default(true),
  /** Threats to look into, worst first. */
  maxThreats: z.int().min(1).max(50).default(8),
  /**
   * How a threat is looked into. `questions` shows its files in one question. `tools` lets the
   * model look around the project with Linie's read-only tools, in a turn that Gezel runs.
   */
  investigate: z.enum(['questions', 'tools']).default('questions'),
  /** With `tools`: what the model may use. */
  tools: z.array(z.enum(OPTIONAL_TOOLS)).default([...OPTIONAL_TOOLS]),
  /** With `tools`: calls one turn may make before the model has to answer. */
  toolCalls: z.int().min(4).max(96).default(32),
  /** Tell which files import each other, and show the neighbors of a threat's files. */
  links: z.boolean().default(false),
  /** Check what files rely on against the code that calls them. Needs `contracts` notes. */
  checkAssumptions: z.boolean().default(false),
});

/** Every part has a default, so a strategy needs to name only what it changes. */
export const StrategySchema = z.strictObject({
  /**
   * When a model that can think before it answers may do so, as much as Gezel's catalog has it do.
   * `second-look` is only for judging claims. `off` is several times as fast, but then some models
   * answer at once that nothing is wrong: Qwen 3.8 27B missed half of some plain flaws that way.
   */
  thinking: z.enum(['off', 'second-look', 'model-default']).default('model-default'),
  /**
   * Whether a question says what each field of its answer is for. Engines hold a model to the
   * shape of an answer and do not show it, so with `named` a local model sees only the names.
   * `first-look` leaves them out where a claim is judged.
   */
  fields: z.enum(['named', 'first-look', 'explained']).default('named'),
  /**
   * Room for the answer of a second look. One that is cut off confirms nothing, right or not. At
   * 400, answers about several files were.
   */
  secondLookTokens: z.int().min(100).max(8_000).default(1_200),
  /**
   * What counts as data from outside. `shown`: what the code shown gets from a user or a network.
   * `api`: also what the functions of a library are handed, when they are made to handle it.
   */
  outside: z.enum(['shown', 'api']).default('shown'),
  /**
   * What to do with a weakness that only code elsewhere can make harmful, as in most libraries.
   * `keep` reports it with low confidence, and says so.
   */
  dependent: z.enum(['drop', 'keep']).default('drop'),
  /**
   * When a model gives a concern its category: before it describes the problem, or after. Some
   * take the first that sounds alike when they have to choose before they have thought.
   */
  naming: z.enum(['first', 'last']).default('first'),
  /**
   * Whether a model says at the end of each concern if it still holds. Some models write down a
   * concern and find, while they do, that the code prevents it.
   */
  withdraw: z.boolean().default(false),
  /**
   * How a model rates a problem. `own` leaves it to the model. `by-reach` tells it to go by who can
   * cause the problem and what they gain, and not by what kind of problem it is.
   */
  severity: z.enum(['own', 'by-reach']).default('own'),
  /**
   * How a claim is judged that somebody can slow the program down, fill its memory or stop it.
   * `by-size` asks how large the input has to be, what refuses it and who catches the error.
   */
  overload: z.enum(['as-any-claim', 'by-size']).default('as-any-claim'),
  /**
   * When to show what the security reference says. `second-look` shows the article about the kind
   * of flaw that is claimed, `first-look` short advice on the functions that a file uses.
   */
  reference: z.enum(['none', 'second-look', 'first-look', 'both']).default('none'),
  /**
   * Whether to look again at what the reviews of single files found, with the files around them. A
   * finding gets a note when the model can point at the line that may prevent it.
   */
  recheck: z.enum(['on', 'off']).default('on'),
  /**
   * For that second look, when no file that imports the one with the finding fits into the question.
   * `where-used` shows the lines around the place where such a file uses it.
   */
  longCallers: z.enum(['left-out', 'where-used']).default('left-out'),
  /**
   * For the same second look, what to do with answers from work lists that the user kept. `similar`
   * shows those that call another finding of the same kind no problem, and the lines they point at.
   */
  answers: z.enum(['left-out', 'similar']).default('left-out'),
  review: ReviewSchema.prefault({}),
  project: ProjectSchema.prefault({}),
});
export type Strategy = z.infer<typeof StrategySchema>;
export type StrategyChanges = z.input<typeof StrategySchema>;

export const DEFAULT_STRATEGY: Strategy = StrategySchema.parse({});

/**
 * Models that do better when they are asked another way, however they are run and quantized. Each
 * change was measured with Liniebench on real code it was not tuned on: see docs/liniebench.md.
 */
const MODEL_STRATEGIES: readonly { model: RegExp; changes: StrategyChanges }[] = [
  // Qwen 3.8 27B found 12 of 55 real flaws instead of 3, and left the safe files alone. On `test`
  // it did better on 4 cases and worse on 5.
  { model: /^qwen3\.8-27b($|[-:])/, changes: { outside: 'api' } },
];

/**
 * How Linie questions a model when nobody chose a strategy. The benchmark tries `changes` to
 * that, so what it compares differs from what people get in one thing, whatever the model.
 */
export function strategyFor(model: string, changes: StrategyChanges = {}): Strategy {
  const suits = MODEL_STRATEGIES.find((entry) => entry.model.test(modelLabel(model)))?.changes;
  if (!suits && Object.keys(changes).length === 0) return DEFAULT_STRATEGY;
  const base = suits ?? {};
  return StrategySchema.parse({
    ...base,
    ...changes,
    review: { ...base.review, ...changes.review },
    project: { ...base.project, ...changes.project },
  });
}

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
