import type { FileFinding } from '@bendyline/linie';
import { z } from 'zod';
import { type Asker, ask } from '../ask.ts';
import { toFinding } from '../concerns.ts';
import type { Strategy } from '../strategy.ts';
import { PROBES, type ProbeId } from './catalog.ts';
import type { Place } from './places.ts';

/** Asks a model about each place that a probe found, and holds it to an answer for every one. */

/** More than this, and a model starts to skip some. */
export const PLACES_A_QUESTION = 10;
const TOKENS_A_PLACE = 250;

/** In this order, so that a model has looked for the evidence when it decides. */
const AnswerSchema = z.object({
  places: z.array(
    z.object({
      line: z.int(),
      whatComesIn: z.string(),
      whatStopsIt: z.string(),
      explanation: z.string(),
      verdict: z.enum(['flaw', 'prevented', 'harmless', 'not shown']),
      severity: z.enum(['low', 'medium', 'high', 'critical']),
    }),
  ),
});
const ANSWER_JSON_SCHEMA = z.toJSONSchema(AnswerSchema);

const TASK = 'Task: check the places listed below for one kind of flaw, and for nothing else.';

const HOW_TO_ANSWER = `Give one answer for every line in the list, also for those that are fine:

- line: its number.
- whatComesIn: the exact code where data from outside enters, copied without the line number, or "none".
- whatStopsIt: the exact code that prevents the flaw, or "none".
- explanation: for a flaw, what an attacker does and what they gain. Otherwise, why it is none. One or two sentences.
- verdict: "flaw" if the code shown has it. "prevented" if the code shown stops it. "harmless" if nobody else decides what gets there, or nothing depends on it. "not shown" if it would be a flaw, and only code that is not shown decides whether somebody can use it.
- severity: how serious it is if it is a flaw.

Data from outside is what a user, a visitor, a client, another computer, or a file that somebody else wrote decides. Most places are fine. Do not call one a flaw to be on the safe side, and do not leave one out.`;

const LIBRARY =
  'This may be code of a library. Then what other code hands to its functions is data from outside too, if the function is made to handle what others send.';

/** Everything here that shapes an answer, for versioning. */
export const probeVersionParts = (probes: readonly ProbeId[]): unknown[] => [
  ...[TASK, HOW_TO_ANSWER, LIBRARY, ANSWER_JSON_SCHEMA, PLACES_A_QUESTION, 'repeats merged'],
  ...probes.map((id) => {
    const { places, onlyWith, ...rest } = PROBES[id];
    return [id, String(places), String(onlyWith), rest];
  }),
];

/**
 * What became of one place. Every place that was found has one, so that none is lost silently.
 * `no answer` is for a place that the model left out, and `not asked` for one too many in a file.
 */
export const ProbedSchema = z.strictObject({
  probe: z.string(),
  line: z.int().min(1),
  verdict: z.enum(['flaw', 'prevented', 'harmless', 'not shown', 'no answer', 'not asked']),
});
export type Probed = z.infer<typeof ProbedSchema>;

const list = (title: string, items: readonly string[]) =>
  [title, ...items.map((item) => `- ${item}`)].join('\n');

function questionAbout({ outside }: Strategy, probe: ProbeId, places: readonly Place[]): string[] {
  const { ask: what, wrong, fine } = PROBES[probe];
  return [
    TASK,
    what,
    list('How it goes wrong:', wrong),
    list('What settles that a place is fine:', fine),
    ...(outside === 'api' ? [LIBRARY] : []),
    list(
      'These are the places. Linie found them by how the line looks, which says nothing about whether there is a flaw:',
      places.map(({ line, known }) => `line ${line}${known ? ` (${known})` : ''}`),
    ),
    HOW_TO_ANSWER,
  ];
}

/**
 * Ask about places of one probe. `material` is what the model has already read, so that it need not
 * read it again. Returns what became of each place, and a finding for each that it calls a flaw.
 */
export async function askProbe(
  asker: Asker,
  request: {
    probe: ProbeId;
    places: readonly Place[];
    material: string;
    lines: readonly string[];
  },
): Promise<(Probed & { finding?: FileFinding })[]> {
  const { probe, places, material, lines } = request;
  const reply = await ask(asker, {
    schema: AnswerSchema,
    jsonSchema: ANSWER_JSON_SCHEMA,
    maxTokens: TOKENS_A_PLACE * (places.length + 1),
    parts: [material, ...questionAbout(asker.strategy, probe, places)],
  });
  const answers = typeof reply === 'string' ? [] : reply.places;
  return places.map(({ line }) => {
    // Linie chose the lines. An answer about another one is about nothing that was asked.
    const answer = answers.find((item) => item.line === line);
    if (!answer) return { probe, line, verdict: 'no answer' };
    const { verdict, severity, explanation } = answer;
    if (verdict !== 'flaw') return { probe, line, verdict };
    const { category, title, cwes } = PROBES[probe];
    const { finding } = toFinding(
      {
        ...{ line, category, title },
        quote: lines[line - 1] as string,
        attack: explanation,
        severity,
      },
      lines,
    );
    return { probe, line, verdict, finding: { ...finding, cwe: cwes[0] } };
  });
}
