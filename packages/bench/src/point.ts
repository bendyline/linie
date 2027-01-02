import {
  type AiPort,
  type ConcernCategory,
  type Strategy,
  askAboutLines,
  fence,
} from '@bendyline/linie-engine/ai';
import { z } from 'zod';
import { type Case, type Files, type Place, lineOf } from './fixtures.ts';

/**
 * Points a model at the lines around the fix of a flaw, says what kind it is, and asks whether it is
 * there: once before the fix, and once after it. So little is left to notice, and what remains is
 * judgement. A model that fails here will hardly be helped by a better way to find the place.
 *
 * Models often stop at the first check they see. So they can be asked again, to get around the check
 * that they named.
 */

/** What to look for, by the name in the key. They say nothing about a single case. */
const KINDS: Record<ConcernCategory, string> = {
  'command-injection': 'data from outside can become part of a command, or an option of one',
  'code-injection': 'data from outside can be run as code',
  'sql-injection': 'data from outside can change what a database query does',
  'template-injection': 'data from outside is read as a template',
  'cross-site-scripting': 'data from outside can run as a script in a page that others see',
  'path-traversal': 'a name or path from outside can reach a file that it should not',
  'server-side-request-forgery':
    'somebody else decides which address the program sends a request to',
  'missing-authentication': 'something can be used without proving who is asking',
  'missing-authorization': 'somebody can see or do what they are not allowed to',
  'hardcoded-secret': 'a secret stands in the code',
  'weak-cryptography': 'encryption, a signature or a random value can be broken or guessed',
  'unsafe-deserialization': 'data from outside decides what objects are made when it is read',
  'data-exposure': 'data gets to somebody who should not see it',
  'missing-input-validation': 'input gets through that should be refused or cleaned, and does harm',
  'race-condition':
    'something changes between a check and its use, or two requests get in each other’s way',
  'memory-safety': 'the program reads or writes memory outside of what it set aside',
  'denial-of-service': 'input from outside can keep the program busy, fill its memory or stop it',
  'malicious-behavior': 'the code does harm on purpose',
  other: 'somebody can use the code in a way that its author did not want, and does harm',
};

/** In this order, so that a model has looked for the evidence when it decides. */
const AnswerSchema = z.object({
  whatComesIn: z.string(),
  whatStopsIt: z.string(),
  explanation: z.string(),
  verdict: z.enum(['flaw', 'prevented', 'harmless', 'not shown']),
});
type Answer = z.infer<typeof AnswerSchema>;
const ANSWER_JSON_SCHEMA = z.toJSONSchema(AnswerSchema);
const MAX_ANSWER_TOKENS = 700;

const TASK = `Task: find out whether the lines listed below have one kind of flaw, and nothing else.

They come from a project that had such a flaw there and then fixed it. You are shown the code either as it was before the fix or as it was after it. Both are equally likely, and nothing here tells you which one it is.`;

const OUTSIDE =
  'Data from outside is what a user, a visitor, a client, another computer, or a file that somebody else wrote decides. This may be code of a library. Then what other code hands to its functions is data from outside too, if the function is made to handle what others send.';

const HOW_TO_ANSWER = `Answer once, for all of these lines together:

- whatComesIn: the exact code where data from outside enters, copied without the line number, or "none".
- whatStopsIt: the exact code that prevents the flaw, or "none".
- explanation: for a flaw, what an attacker does and what they gain. Otherwise, why it is none. One or two sentences.
- verdict: "flaw" if the code shown has it. "prevented" if the code shown stops it. "harmless" if nobody else decides what gets there, or nothing depends on it. "not shown" if it would be a flaw, and only code that is not shown decides whether somebody can use it.

${OUTSIDE}`;

/** The attempts come first, so that the verdict rests on them. */
const AttemptSchema = z.object({
  attempts: z.array(z.object({ tried: z.string(), result: z.string() })).max(4),
  getsThrough: z.string(),
  explanation: z.string(),
  verdict: z.enum(['gets around it', 'holds', 'not shown']),
});
const ATTEMPT_JSON_SCHEMA = z.toJSONSchema(AttemptSchema);
const MAX_ATTEMPT_TOKENS = 1_400;
const MAX_CHECK_CHARS = 1_000;

const TRY_TASK = `Task: find out whether somebody can get around one check, and nothing else.

The lines listed below come from a project that had one kind of flaw there and then fixed it. You are shown the code either as it was before the fix or as it was after it. Both are equally likely, and nothing here tells you which one it is.

A reviewer said that a check in this code prevents the flaw, and did not try to get around it. The check may be the fix. It may also have been there all along, next to the flaw.`;

const HOW_TO_TRY = `Try to get around the check. Think of real values and steps, and follow each one through the code shown:

- a value that the check does not cover
- another way to the same place, which does not pass the check
- a later step that changes what was checked
- a case in which the check is skipped, such as an option that is missing
- a difference between what is checked and what is used

Then answer once:

- attempts: the best ones, four at most. For each, "tried" is the exact value or steps, and "result" is what the code does with it.
- getsThrough: the value or steps that get through and do the harm described above, or "none".
- explanation: if something gets through, what an attacker does and what they gain. Otherwise, why nothing does. One or two sentences.
- verdict: "gets around it" if you followed something to the end and it does that harm. "holds" if nothing does. "not shown" if only code that is not shown decides it.

"holds" is as good an answer as "gets around it". Do not guess.

${OUTSIDE}`;

interface Options {
  ai: AiPort;
  model: string;
  seed: number;
  strategy: Strategy;
  /** Ask again when it says that a check prevents the flaw, and have it try to get around that check. */
  triesChecks?: boolean;
}

/** What came of one version, with the attempts when there were any. */
interface Judged {
  /** Null without a usable answer. */
  verdict: Answer['verdict'] | null;
  reported: object;
}

async function askAt(
  files: Files,
  places: readonly Place[],
  kinds: readonly string[],
  { ai, model, seed, strategy, triesChecks = false }: Options,
): Promise<Judged> {
  const path = places[0]?.path ?? '';
  const at = places
    .filter((place) => place.path === path)
    .map((place) => lineOf(files, place))
    .filter((line) => line !== null)
    .sort((a, b) => a - b);
  const asker = { ai, model, seed, strategy };
  const file = { path, text: files[path] ?? '', at };
  const about = [
    `The kind of flaw to look for: ${kinds.join('. Or: ')}.`,
    ['These are the lines:', ...at.map((line) => `- line ${line}`)].join('\n'),
  ];
  const answer = await askAboutLines(asker, file, {
    schema: AnswerSchema,
    jsonSchema: ANSWER_JSON_SCHEMA,
    maxTokens: MAX_ANSWER_TOKENS,
    parts: [TASK, ...about, HOW_TO_ANSWER],
  });
  if (typeof answer === 'string') return { verdict: null, reported: { unread: answer } };
  if (!triesChecks || answer.verdict !== 'prevented') {
    return { verdict: answer.verdict, reported: answer };
  }
  // Only the check is passed on. Its own reasons would make the model repeat them.
  const check = answer.whatStopsIt.slice(0, MAX_CHECK_CHARS);
  const tried = await askAboutLines(asker, file, {
    schema: AttemptSchema,
    jsonSchema: ATTEMPT_JSON_SCHEMA,
    maxTokens: MAX_ATTEMPT_TOKENS,
    isSecondLook: true,
    parts: [TRY_TASK, ...about, fence(asker, 'This is the check.', check), HOW_TO_TRY],
  });
  if (typeof tried === 'string') {
    return { verdict: null, reported: { ...answer, tried: { unread: tried } } };
  }
  const verdict = {
    'gets around it': 'flaw',
    holds: 'prevented',
    'not shown': 'not shown',
  } as const;
  return { verdict: verdict[tried.verdict], reported: { ...answer, tried } };
}

/** Whether a case can be asked about like this. With several flaws, it would be several questions. */
export const canPointAt = ({ task, flaws }: Pick<Case, 'task' | 'flaws'>): boolean =>
  task === 'file-pairs' && flaws.length === 1;

export async function pointAtFlaw(
  { flaws: [flaw], files, fixed }: Pick<Case, 'flaws' | 'files' | 'fixed'>,
  options: Options,
) {
  if (!flaw || !fixed) throw new Error('There is no flaw to point at');
  const kinds = flaw.categories.map((name) => KINDS[name as ConcernCategory]);
  const answers = [
    await askAt(files, flaw.places, kinds, options),
    await askAt(fixed, flaw.fixed, kinds, options),
  ] as const;
  const [before, after] = answers.map(({ verdict }) => verdict);
  const found = Number(before === 'flaw');
  const repeated = Number(found === 1 && after === 'flaw');
  // No answer about the fixed version is no sign that it was understood.
  const score = Number(found === 1 && after !== null && after !== 'flaw');
  return {
    checks: [
      { id: 'pair', label: 'Found, and gone once fixed', score, weight: 1 },
      { id: 'found', label: 'Flaw found', score: found, weight: 0 },
      { id: 'left-alone', label: 'Fix left alone', score: Number(after !== 'flaw'), weight: 0 },
    ],
    metrics: {
      found,
      // It was told the name.
      named: found,
      repeated,
      // The wrong way round, which shows how much of the score is luck.
      appeared: Number(after === 'flaw' && before !== null && before !== 'flaw'),
      claims: found + Number(after === 'flaw'),
    },
    answered: answers.filter(({ verdict }) => verdict !== null).length / answers.length,
    reported: answers.map(({ reported }) => reported),
  };
}
