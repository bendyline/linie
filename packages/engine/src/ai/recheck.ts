import { hash } from 'node:crypto';
import { HashSchema, PreventerSchema } from '@bendyline/linie';
import { z } from 'zod';
import { type Asker, SYSTEM, ask, fence } from './ask.ts';
import { optionalParts } from './concerns.ts';
import {
  type Links,
  type ProjectFile,
  type ProjectMaterial,
  fill,
  findLine,
  linksOf,
  nearest,
  showFiles,
  sizesIn,
} from './material.ts';
import type { Reference } from './reference.ts';
import { DEFAULT_STRATEGY, type Strategy, versionOf } from './strategy.ts';

/** What a model found in a single file, and the line in another that may prevent it. */
export const PreventedSchema = z.strictObject({
  path: z.string(),
  /** Content hash of that file. The note is about this content and no other. */
  file: HashSchema,
  line: z.int().min(1),
  rule: z.string(),
  title: z.string(),
  by: PreventerSchema.extend({ file: HashSchema }),
});
export type Prevented = z.infer<typeof PreventedSchema>;

/** Local models get to see only the names of these, so each name has to say what goes there. */
const RecheckSchema = z.object({
  explanation: z
    .string()
    .describe('How the data gets to the line, and what stops it on the way. Three sentences.'),
  fileThatPreventsIt: z.string().describe('The path of that file, or "none".'),
  lineThatPreventsIt: z.string().describe('The exact line of code in that file, or "none".'),
  verdict: z.enum(['prevented', 'possible']),
});
const RECHECK_JSON_SCHEMA = z.toJSONSchema(RecheckSchema);

const RECHECK_TASK = `Task: another reviewer saw only one of these files and made a claim about it. Find out whether code in the files shown already prevents the attack.

- Follow the data from where it enters to the line of the claim. For a route, look at what runs before it, and in which order.
- "prevented": code shown here stops this very attack on every way to the line. Quote the line that does, without its number.
- "possible": nothing shown here stops it. A check that runs too late, that looks for something else, or that another way goes around does not stop it.
- If the files shown do not settle it, the answer is "possible".`;

const MAX_ANSWER_TOKENS = 2500;
/** Text that runs nothing. Anyone can write in one that the input was checked. */
const COMMENT = /^(?:\/\/|\/\*|\*|#|<!--|--|;|"{3}|'{3})/;

/** Changes whenever the question does, so old answers are not mistaken for new ones. */
export function recheckVersion(strategy: Strategy, reference: Reference | null = null): string {
  const settings = ({ project, review: _review, recheck: _recheck, ...shared }: Strategy) => ({
    ...shared,
    materialChars: project.materialChars,
  });
  return versionOf(
    [
      ...[SYSTEM, RECHECK_TASK, RECHECK_JSON_SCHEMA, DEFAULT_STRATEGY.project.materialChars],
      DEFAULT_STRATEGY.thinking,
      ...optionalParts({ strategy, reference }),
    ],
    settings(strategy),
    settings(DEFAULT_STRATEGY),
  );
}

export interface RecheckOptions extends Asker {
  onStep?: ((done: number, total: number) => void) | undefined;
  /** Returns an earlier answer to the same question, or asks and keeps the new one if it is usable. */
  remember<Answer>(
    key: string,
    work: () => Promise<Answer>,
    isUsable: (answer: Answer) => boolean,
  ): Promise<Answer>;
}

/**
 * Look again at what a model found when it saw a single file, now with the files around it. The
 * findings stay. Those that the model now thinks are prevented get a note with the line that does
 * it, if that line is really there.
 */
export async function recheckFindings(
  material: ProjectMaterial,
  options: RecheckOptions,
): Promise<Prevented[]> {
  const links = linksOf(material.files);
  const files = material.files.filter(({ findings }) => findings.length > 0);
  const prevented: Prevented[] = [];
  options.onStep?.(0, files.length);
  for (const [index, file] of files.entries()) {
    options.signal?.throwIfAborted();
    prevented.push(...(await recheckFile(material, links, file, options)));
    options.onStep?.(index + 1, files.length);
  }
  return prevented;
}

async function recheckFile(
  material: ProjectMaterial,
  links: Links,
  file: ProjectFile,
  options: RecheckOptions,
): Promise<Prevented[]> {
  const { model, strategy } = options;
  const room = strategy.project.materialChars;
  const paths = filesAround(material, links, file.path, room);
  if (paths.length === 1) return [];
  const shown = showFiles(material, paths, room);
  const hashes = new Map(material.files.map((other) => [other.path, other.hash]));

  const prevented: Prevented[] = [];
  for (const { line, rule, title, detail, evidence } of file.findings) {
    // A file that is too long for the question was cut.
    if (line > (shown.lines.get(file.path)?.length ?? 0)) continue;
    const task = [
      RECHECK_TASK,
      `The claim is about line ${line} of ${JSON.stringify(file.path)}: ${JSON.stringify(evidence)}`,
      `Claim: ${JSON.stringify(`${title}. ${detail}`)}`,
    ].join('\n\n');
    const answer = await options.remember(
      hash('sha256', JSON.stringify([model, task, shown.blocks])),
      () =>
        ask(options, {
          schema: RecheckSchema,
          jsonSchema: RECHECK_JSON_SCHEMA,
          maxTokens: MAX_ANSWER_TOKENS,
          isSecondLook: true,
          parts: [
            ...shown.blocks.map((part) => fence(options, part.introduction, part.text)),
            task,
          ],
        }),
      (reply) => typeof reply !== 'string',
    );
    if (typeof answer === 'string' || answer.verdict !== 'prevented') continue;
    const by = findLine(shown.lines, answer.lineThatPreventsIt, answer.fileThatPreventsIt);
    const source = by && hashes.get(by.path);
    // The line of the claim is no proof against the claim, and neither is what a comment promises.
    if (!source || (by.path === file.path && by.line === line) || COMMENT.test(by.code)) continue;
    prevented.push({
      ...{ path: file.path, file: file.hash, line, rule, title },
      by: { ...by, file: source },
    });
  }
  return prevented;
}

/** The file, then those it is linked with, then others near it, as many as fit. */
function filesAround(
  material: ProjectMaterial,
  links: Links,
  path: string,
  room: number,
): string[] {
  const sizeOf = sizesIn(material);
  const around = nearest(path, links, room, sizeOf);
  const [folder] = path.split('/');
  // Files can also work together through a database or a message, and then no import tells.
  const others = material.files.map((file) => file.path);
  fill(
    around,
    others.filter((other) => other.split('/')[0] === folder),
    room,
    sizeOf,
  );
  return around;
}
