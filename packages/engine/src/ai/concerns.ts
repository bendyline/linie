import type { FileFinding } from '@bendyline/linie';
import { z } from 'zod';
import { linesAround } from '../analyzers/source-text.ts';
import { type Asker, ask, fence } from './ask.ts';
import { explainFields } from './explain.ts';
import type { Strategy } from './strategy.ts';

/** What kind of problem a concern is, with the weakness it usually maps to. */
const CATEGORIES = {
  'command-injection': 'CWE-78',
  'code-injection': 'CWE-94',
  'sql-injection': 'CWE-89',
  'template-injection': 'CWE-1336',
  'cross-site-scripting': 'CWE-79',
  'path-traversal': 'CWE-22',
  'server-side-request-forgery': 'CWE-918',
  'missing-authentication': 'CWE-306',
  'missing-authorization': 'CWE-862',
  'hardcoded-secret': 'CWE-798',
  'weak-cryptography': 'CWE-327',
  'unsafe-deserialization': 'CWE-502',
  'data-exposure': 'CWE-200',
  'missing-input-validation': 'CWE-20',
  'race-condition': 'CWE-362',
  'memory-safety': 'CWE-119',
  'denial-of-service': 'CWE-400',
  'malicious-behavior': 'CWE-506',
  other: null,
} as const;
export type ConcernCategory = keyof typeof CATEGORIES;
export const CONCERN_CATEGORIES = Object.keys(CATEGORIES) as [
  ConcernCategory,
  ...ConcernCategory[],
];

/** Families of flaws, for a strategy that looks for one at a time. `other` fits in any. */
export const KINDS: readonly { look: string; categories: readonly ConcernCategory[] }[] = [
  {
    look: 'data from outside that becomes part of a command, code, a query, a page, a path or an address, or that is deserialized',
    categories: [
      'command-injection',
      'code-injection',
      'sql-injection',
      'template-injection',
      'cross-site-scripting',
      'path-traversal',
      'server-side-request-forgery',
      'unsafe-deserialization',
    ],
  },
  {
    look: 'who may do what: a missing or weak check of who is asking or what they may touch, secrets in the code, weak cryptography, and data shown to the wrong person',
    categories: [
      'missing-authentication',
      'missing-authorization',
      'hardcoded-secret',
      'weak-cryptography',
      'data-exposure',
    ],
  },
  {
    look: 'what happens with values and timing that the author did not expect: the wrong type or shape of input, two requests at once, input that takes forever or fills the memory, and code that is harmful on purpose',
    categories: [
      'missing-input-validation',
      'race-condition',
      'denial-of-service',
      'memory-safety',
      'malicious-behavior',
    ],
  },
];

export const ConcernSchema = z.object({
  line: z.int().describe('Line number of the problem.'),
  quote: z.string().describe('The exact code on that line, copied without the line number.'),
  category: z.enum(CONCERN_CATEGORIES),
  attack: z
    .string()
    .describe('How an attacker would use it: what they control and what they gain.'),
  severity: z.enum(['low', 'medium', 'high', 'critical']),
  title: z.string().describe('The problem in a few words.'),
});
export type Concern = z.infer<typeof ConcernSchema> & {
  /** False when the model took it back. Only asked by strategies that let it. */
  holds?: boolean;
};

const HOLDS = z
  .boolean()
  .describe(
    'Read the code again. True if it really allows this attack. False if a check stops it, if it needs something that is not shown, or if it is only a remark.',
  );

type WithConcerns = z.ZodObject<{ concerns: z.ZodArray<z.ZodObject> }>;

/** Added to every question that asks for concerns, by a strategy that has severity go by reach. */
const SEVERITY_TASK = `Choose the severity of a problem by who can cause it and what they gain, not by what kind of problem it is.

- "critical": anyone who can reach the program takes it over, or reads or changes everyone's data.
- "high": somebody who should not be able to runs code, or reads or changes the data of others.
- "medium": the same, but something unusual has to happen first, or a person has to be talked into it. Or the program stops for others.
- "low": the harm stays with whoever causes it, or only somebody who is trusted with more already can cause it.

If the code shown does not tell who can cause it, choose the lower of the two that could fit.`;

/** What a strategy adds to a question that asks for concerns. */
export const concernParts = ({ severity }: Strategy): string[] =>
  severity === 'by-reach' ? [SEVERITY_TASK] : [];

/** For claims about time, memory and crashes. Used wherever such a claim is judged. */
const OVERLOAD_HINT = `This claim is about a program that gets slow, runs out of memory or stops. Large input always takes longer, and that alone is no problem. Say in your answer how large or how deep the input has to be, what limits it on the way, and what happens to the error if there is one.

- The attack works if a small input costs far more than it should: the work grows much faster than the input, a number in the input decides how much is made, or one input stops the program for everyone.
- The attack is prevented if a limit refuses such input before it gets to the line, or if the error is caught, so that only this one input fails.`;

/** What a strategy adds where a claim about a finding is judged. */
export const judgingParts = (
  { overload }: Strategy,
  { rule }: Pick<FileFinding, 'rule'>,
): string[] => (overload === 'by-size' && rule === 'ai/denial-of-service' ? [OVERLOAD_HINT] : []);

/** Whether a strategy asks for concerns in another shape than usual. */
export const changesConcerns = ({ withdraw, naming }: Strategy) => withdraw || naming === 'last';

export const asksForConcerns = (schema: z.ZodType): boolean =>
  schema instanceof z.ZodObject && 'concerns' in schema.shape;

/**
 * A question that asks for concerns, in the shape that a strategy wants. A
 * model fills in the fields in order, so what comes last is thought over most.
 */
export function shapeConcerns<Schema extends z.ZodType>(
  schema: Schema,
  strategy: Strategy,
): Schema {
  if (!(schema instanceof z.ZodObject) || !asksForConcerns(schema)) return schema;
  const { concerns } = (schema as unknown as WithConcerns).shape;
  const { category, severity, ...rest } = concerns.element.shape;
  const { line, quote, title, attack, ...more } = rest;
  const shape =
    strategy.naming === 'last'
      ? { line, quote, title, attack, ...more, category, severity }
      : concerns.element.shape;
  const item = z.object({
    ...shape,
    ...(strategy.withdraw ? { holds: HOLDS } : {}),
  } as z.ZodRawShape);
  const list = z
    .array(item)
    .max(10)
    .describe(concerns.description ?? '');
  return schema.extend({ concerns: list }) as unknown as Schema;
}

/** The order matters: the model has to look for evidence before it may decide. */
const SecondLookSchema = z.object({
  entryQuote: z
    .string()
    .describe('The exact code where data from outside enters, or "none" if it is not shown.'),
  protectionQuote: z
    .string()
    .describe('The exact code that already prevents the attack, or "none".'),
  reason: z.string().describe('One or two sentences.'),
  verdict: z.enum(['real', 'handled', 'speculative']),
});
const SECOND_LOOK_JSON_SCHEMA = z.toJSONSchema(SecondLookSchema);

const SECOND_LOOK_TASK = `Task: check a claim that another reviewer made about this code. Such claims are wrong more often than right, so look for the evidence yourself.

- "real": the code shows data from outside reaching that line without a check that stops the attack. You must quote where the data enters.
- "handled": the code already prevents the attack. Quote the part that does.
- "speculative": the claim depends on something that is not shown, or no outside data reaches the line.`;

/**
 * For a flaw in how the code does something, such as a password that is kept as it is. No data from
 * outside gets to such a line, so the task above would call every one of them speculative.
 */
export const CODE_LOOK_TASK = `Task: check a claim that another reviewer made about this code. Such claims are often wrong, so look for the evidence yourself. The claim is about how the code does something, so it is right or wrong without any data from outside.

- "real": the code does what the claim says, somebody gains from it, and nothing shown prevents that. In entryQuote, copy the exact line that shows it.
- "handled": the code already prevents the harm. Quote the part that does.
- "speculative": nothing that matters depends on it, the code does not do what the claim says, or the claim depends on something that is not shown.`;

const LIBRARY_HINT =
  'This may be code of a library. Then the arguments of a function that other code calls are data from outside, if the function is made to handle what others send. The claim is "real" if such input does harm although the function is used as it is meant to be used. Quote the line where the function receives it.';
/**
 * For a second look that tells a weakness from a way to reach it. A model that
 * takes words literally calls a flaw in a library speculative otherwise,
 * because the code that calls it is not shown.
 */
const CarefulLookSchema = SecondLookSchema.extend({
  entryQuote: z
    .string()
    .describe('Code copied from the file: where the data comes in. "none" if it does not.'),
  protectionQuote: z
    .string()
    .describe(
      'Code copied from the file: what already prevents the attack. "none" if nothing does.',
    ),
  verdict: z.enum(['real', 'depends', 'handled', 'wrong']),
});
const CAREFUL_LOOK_JSON_SCHEMA = z.toJSONSchema(CarefulLookSchema);
const CAREFUL_LOOK_TASK = `Task: check a claim that another reviewer made about this code. Such claims are often wrong, so look for the evidence yourself.

First decide whether the weakness is there: would this code do harm if it got the input that the claim describes? Then decide whether such input can get here. Judge the weakness and not the wording: a claim that is right about the harm, and wrong about a detail of how it happens, is not wrong.

- "real": the weakness is there, and the code shows data from outside reaching it. Quote the code where the data enters.
- "depends": the weakness is there, but code that is not shown decides whether an attacker reaches it. For example, the input is an argument of this function. Quote the code where it comes in.
- "handled": the code already prevents the attack. Quote the part that does.
- "wrong": the code does not do what the claim says, or the input could only come from someone who controls the program anyway, or the claim is a remark and names no harm.

Quote only code, without a line number or a comment of your own.`;
const DEPENDS_NOTE = 'Whether an attacker can reach this depends on the code that calls it.';

const REFERENCE_HINT =
  'A reference about this kind of problem is shown above. It does not know this code. Use it to tell whether the code does what stops the attack, or something that only looks like it.';

export const REASONS_TO_SET_ASIDE = [
  'quote not in file',
  'withdrawn',
  'already handled',
  'speculative',
  'not as claimed',
  'no usable answer',
] as const;
export type ReasonToSetAside = (typeof REASONS_TO_SET_ASIDE)[number];

/** Everything here that shapes an answer, for versioning. */
export const CONCERN_VERSION_PARTS = [SECOND_LOOK_TASK, SECOND_LOOK_JSON_SCHEMA];

/** The same for what only some strategies use. */
export function optionalParts({ strategy, reference }: Pick<Asker, 'strategy' | 'reference'>) {
  return [
    ...(strategy.fields !== 'named' ? [explainFields({})] : []),
    ...(strategy.reference === 'none' ? [] : [REFERENCE_HINT, reference?.version ?? null]),
    ...(strategy.withdraw ? [HOLDS.description] : []),
    ...(strategy.naming === 'last' ? ['named last'] : []),
    ...(strategy.outside === 'api' ? [LIBRARY_HINT] : []),
    ...(strategy.dependent === 'keep' ? [CAREFUL_LOOK_TASK, DEPENDS_NOTE] : []),
    ...concernParts(strategy),
    ...(strategy.overload === 'by-size' ? [OVERLOAD_HINT] : []),
  ];
}

/** A concern as a finding. `line` is null when the quotation is not in the file. */
export function toFinding(
  concern: Concern,
  lines: readonly string[],
): { finding: FileFinding; line: number | null } {
  const line = findQuote(lines, concern.quote, concern.line);
  return {
    line,
    finding: {
      rule: `ai/${concern.category}`,
      severity: concern.severity,
      confidence: 'low',
      title: concern.title.trim().slice(0, 200) || 'A possible problem',
      detail: concern.attack.trim().slice(0, 1000),
      cwe: CATEGORIES[concern.category],
      line: line ?? Math.min(Math.max(concern.line, 1), lines.length),
      evidence: (line === null ? concern.quote : (lines[line - 1] as string)).trim().slice(0, 200),
      ...(line === null ? {} : { around: linesAround(line, (at) => lines[at - 1]) }),
    },
  };
}

/** What a second look made of a concern: the finding to keep, or why there is none. */
export type Judgement = { kept: FileFinding } | { kept: null; why: ReasonToSetAside };

/**
 * Ask whether the code really shows the problem. Returns the finding if it does.
 * `material` must be what the model saw when it raised the concern.
 */
export async function secondLook(
  asker: Asker,
  request: {
    material: string;
    /** Every line the model was shown, to check its quotation. */
    shown: readonly string[];
    finding: FileFinding;
    /** The file it is in. */
    path: string;
    /** The material shows other files too. */
    isProject?: boolean;
    /** What makes the claim real: that data from outside gets there, or what the code does. */
    proof?: 'input' | 'code';
    /** What Linie worked out by itself, so that it is not up for judgement. Its own words only. */
    certain?: string | undefined;
  },
): Promise<Judgement> {
  const { finding, path, isProject = false, proof = 'input', certain } = request;
  const where = `line ${finding.line}${isProject ? ` of ${JSON.stringify(path)}` : ''}`;
  const { strategy, reference } = asker;
  const about = /second-look|both/.test(strategy.reference) && reference?.about(path, finding);
  const isCareful = strategy.dependent === 'keep' && proof === 'input';
  const task = proof === 'code' ? CODE_LOOK_TASK : isCareful ? CAREFUL_LOOK_TASK : SECOND_LOOK_TASK;
  const answer = await ask(asker, {
    schema: isCareful ? CarefulLookSchema : SecondLookSchema,
    jsonSchema: isCareful ? CAREFUL_LOOK_JSON_SCHEMA : SECOND_LOOK_JSON_SCHEMA,
    maxTokens: asker.strategy.secondLookTokens,
    isSecondLook: true,
    parts: [
      request.material,
      ...(about ? [fence(asker, 'This is from a security reference.', about), REFERENCE_HINT] : []),
      task,
      ...(strategy.outside === 'api' && task === SECOND_LOOK_TASK ? [LIBRARY_HINT] : []),
      ...judgingParts(strategy, finding),
      `The claim is about ${where}: ${JSON.stringify(finding.evidence)}`,
      `Claim: ${JSON.stringify(`${finding.title}. ${finding.detail}`)}`,
      ...(certain ? [certain] : []),
    ],
  });
  if (typeof answer === 'string') return { kept: null, why: 'no usable answer' };
  if (answer.verdict === 'handled') return { kept: null, why: 'already handled' };
  if (answer.verdict === 'speculative') return { kept: null, why: 'speculative' };
  if (answer.verdict === 'wrong') return { kept: null, why: 'not as claimed' };
  // It must also point at the way in. Guesses usually cannot.
  if (!pointsAtCode(answer, request.shown, finding.line)) return { kept: null, why: 'speculative' };
  if (answer.verdict === 'real') return { kept: { ...finding, confidence: 'medium' } };
  return { kept: { ...finding, confidence: 'low', detail: `${finding.detail} ${DEPENDS_NOTE}` } };
}

/** Some models put their verdict where the quotation should be, and the code in their reason. */
function pointsAtCode(
  { entryQuote, reason }: z.infer<typeof SecondLookSchema | typeof CarefulLookSchema>,
  lines: readonly string[],
  near: number,
): boolean {
  if (!/^\W*(?:real|depends)\W*$/i.test(entryQuote))
    return findQuote(lines, entryQuote, near) !== null;
  const inReason = [...reason.matchAll(/`([^`\n]+)`/g)].map(([, code = '']) => code);
  return inReason.some(
    (code) => squash(code).length >= 2 * MIN_QUOTE && findQuote(lines, code, near) !== null,
  );
}

/** The line that holds a quotation, nearest to where the model said, or null. */
export function findQuote(lines: readonly string[], quote: string, near: number): number | null {
  const plain = quote.split('\n').map((line) => line.replace(/^\s*(?:lines?\s+)?\d+:\s/i, ''));
  // Models quote several lines at times. The first one with content decides.
  const wanted = plain.map(squash).find((line) => line.length >= MIN_QUOTE);
  if (!wanted) return null;
  // Some write a sentence, with the code in it between backticks.
  const inside = [...quote.matchAll(/`([^`\n]+)`/g)].map(([, code = '']) => squash(code));
  for (const text of [wanted, ...inside.filter((code) => code.length >= 2 * MIN_QUOTE)]) {
    let best: number | null = null;
    for (const [index, line] of lines.entries()) {
      if (!squash(line).includes(text)) continue;
      const distance = Math.abs(index + 1 - near);
      if (best === null || distance < Math.abs(best - near)) best = index + 1;
    }
    if (best !== null) return best;
  }
  return null;
}

/**
 * Finds the line where a quoted sentence begins. A sentence in a comment is often broken over several
 * lines, and a model gives it back as one, without the marks at the start of each line. Its beginning
 * is enough, as it is for code.
 */
export function findSentence(lines: readonly string[], quote: string): number | null {
  const plain = (text: string) => squash(text.replace(COMMENT_MARK, ''));
  const wanted = quote.split('\n').map(plain).join('').slice(0, SENTENCE_START);
  if (wanted.length < 2 * MIN_QUOTE) return null;
  let text = '';
  const ends = lines.map((line) => {
    text += plain(line);
    return text.length;
  });
  const at = text.indexOf(wanted);
  return at < 0 ? null : ends.findIndex((end) => end > at) + 1;
}

/** What starts a line of a comment: slashes, stars, hashes, dashes, or the start of one in HTML. */
const COMMENT_MARK = /^\s*(?:\/\/+|\/?\*+|#+|--+|<!--)/;

/** How many characters of a sentence must be right, without the spaces. */
const SENTENCE_START = 60;

/** A shorter quotation, such as a bracket, proves nothing. */
const MIN_QUOTE = 4;

/** Ignore differences in spacing, which models often get wrong. */
function squash(text: string): string {
  return text.replace(/\s+/g, '');
}
