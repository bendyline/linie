import type { FileFinding } from '@bendyline/linie';
import { z } from 'zod';
import { ask } from './ask.ts';
import type { AiPort } from './port.ts';

/** What kind of problem a concern is, with the weakness it usually maps to. */
const CATEGORIES = {
  'command-injection': 'CWE-78',
  'code-injection': 'CWE-94',
  'sql-injection': 'CWE-89',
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
export type Concern = z.infer<typeof ConcernSchema>;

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
const MAX_SECOND_LOOK_TOKENS = 400;

const SECOND_LOOK_TASK = `Task: check a claim that another reviewer made about this code. Such claims are wrong more often than right, so look for the evidence yourself.

- "real": the code shows data from outside reaching that line without a check that stops the attack. You must quote where the data enters.
- "handled": the code already prevents the attack. Quote the part that does.
- "speculative": the claim depends on something that is not shown, or no outside data reaches the line.`;

export const REASONS_TO_SET_ASIDE = [
  'quote not in file',
  'already handled',
  'speculative',
  'no usable answer',
] as const;
export type ReasonToSetAside = (typeof REASONS_TO_SET_ASIDE)[number];

/** Everything here that shapes an answer, for versioning. */
export const CONCERN_VERSION_PARTS = [SECOND_LOOK_TASK, SECOND_LOOK_JSON_SCHEMA];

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
    },
  };
}

/**
 * Ask whether the code really shows the problem. Returns why not, or null if
 * it does. `material` must be what the model saw when it raised the concern.
 */
export async function secondLook(
  ai: AiPort,
  request: {
    model: string;
    material: string;
    /** Every line the model was shown, to check its quotation. */
    shown: readonly string[];
    finding: FileFinding;
    path?: string;
    signal?: AbortSignal | undefined;
  },
): Promise<ReasonToSetAside | null> {
  const { finding, path } = request;
  const where = `line ${finding.line}${path ? ` of ${JSON.stringify(path)}` : ''}`;
  const answer = await ask(ai, {
    model: request.model,
    schema: SecondLookSchema,
    jsonSchema: SECOND_LOOK_JSON_SCHEMA,
    maxTokens: MAX_SECOND_LOOK_TOKENS,
    signal: request.signal,
    parts: [
      request.material,
      SECOND_LOOK_TASK,
      `The claim is about ${where}: ${JSON.stringify(finding.evidence)}`,
      `Claim: ${JSON.stringify(`${finding.title}. ${finding.detail}`)}`,
    ],
  });
  if (typeof answer === 'string') return 'no usable answer';
  if (answer.verdict === 'handled') return 'already handled';
  if (answer.verdict === 'speculative') return 'speculative';
  // It must also point at the way in. Guesses usually cannot.
  return findQuote(request.shown, answer.entryQuote, finding.line) === null ? 'speculative' : null;
}

/** The line that holds a quotation, nearest to where the model said, or null. */
export function findQuote(lines: readonly string[], quote: string, near: number): number | null {
  // Models quote several lines at times. The first one with content decides.
  const wanted = quote
    .split('\n')
    .map((line) => squash(line.replace(/^\s*\d+:\s/, '')))
    .find((line) => line.length >= 4);
  if (!wanted) return null;
  let best: number | null = null;
  for (const [index, line] of lines.entries()) {
    if (!squash(line).includes(wanted)) continue;
    const distance = Math.abs(index + 1 - near);
    if (best === null || distance < Math.abs(best - near)) best = index + 1;
  }
  return best;
}

/** Ignore differences in spacing, which models often get wrong. */
function squash(text: string): string {
  return text.replace(/\s+/g, '');
}
