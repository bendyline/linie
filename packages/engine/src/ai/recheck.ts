import { hash } from 'node:crypto';
import { HashSchema, PreventerSchema } from '@bendyline/linie';
import { z } from 'zod';
import {
  ANSWERED_TASK,
  type Hint,
  type Settled,
  type Similar,
  hintsIn,
  showAnswers,
  similarTo,
} from './answered.ts';
import { type Asker, SYSTEM, ask, fence } from './ask.ts';
import { judgingParts, optionalParts } from './concerns.ts';
import { usesOf } from './imports.ts';
import {
  type Links,
  type ProjectFile,
  type ProjectMaterial,
  type SizeOf,
  fill,
  findLine,
  linksOf,
  nearest,
  showAround,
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
/** They share a quarter of the room, and a few lines of a file tell nothing. */
const MAX_LONG_CALLERS = 3;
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
      ...(strategy.answers === 'similar' ? [ANSWERED_TASK] : []),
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
  /** Answers that call a finding no problem. Only used by strategies that show them. */
  settled?: readonly Settled[] | undefined;
}

/** What is worked out once for all files. */
interface Around {
  links: Links;
  sizeOf: SizeOf;
  /** From answers about other findings. Empty unless the strategy shows them. */
  hints: readonly Hint[];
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
  const settled = options.strategy.answers === 'similar' ? (options.settled ?? []) : [];
  const around: Around = {
    links: linksOf(material.files),
    sizeOf: sizesIn(material),
    hints: hintsIn(
      settled,
      material.files.map(({ path }) => path),
    ),
  };
  const files = material.files.filter(({ findings }) => findings.length > 0);
  const prevented: Prevented[] = [];
  options.onStep?.(0, files.length);
  for (const [index, file] of files.entries()) {
    options.signal?.throwIfAborted();
    prevented.push(...(await recheckFile(material, around, file, options)));
    options.onStep?.(index + 1, files.length);
  }
  return prevented;
}

async function recheckFile(
  material: ProjectMaterial,
  { links, sizeOf, hints }: Around,
  file: ProjectFile,
  options: RecheckOptions,
): Promise<Prevented[]> {
  const { model, strategy } = options;
  const claims = file.findings.map((finding) => ({
    finding,
    similar: similarTo({ ...finding, path: file.path }, hints),
  }));
  const arrange = (room: number) => {
    // Of a file that is too long for one question, half the room goes to the lines around the claim.
    const isLong = sizeOf(file.path) > room;
    const own = isLong ? room / 2 : sizeOf(file.path);
    const paths = filesAround(material, links, file.path, room, (path) =>
      path === file.path ? own : sizeOf(path),
    );
    return { room, isLong, own, paths };
  };
  const all = strategy.project.materialChars;
  const quarter = all / 4;
  // All claims about a file are shown the same files, so that the model reads them only once.
  const hasAnswers = claims.some(({ similar }) => similar.places.length > 0);
  const usual = arrange(hasAnswers ? all - quarter : all);
  // A file that only passes its names on, such as an index, shows nothing about how it is used.
  const callers = (links.get(file.path)?.importedBy ?? []).filter(
    (path) =>
      strategy.longCallers === 'where-used' && usesIn(material, file.path, 1, [path]).length > 0,
  );
  const isCallerShown = callers.some((path) => usual.paths.includes(path));
  const longCallers = isCallerShown ? [] : callers.slice(0, MAX_LONG_CALLERS);
  const { room, isLong, own, paths } =
    longCallers.length > 0 ? arrange(usual.room - quarter) : usual;
  const isAlone = paths.length + longCallers.length === 1;
  if (isAlone && !hasAnswers) return [];
  const together = showFiles(material, isLong ? paths.slice(1) : paths, isLong ? room - own : room);
  const showFor = (line: number, { answers, places }: Similar) => {
    const uses = longCallers.length > 0 ? usesIn(material, file.path, line, longCallers) : [];
    // A file that is shown anyway needs no lines of its own.
    const shown = new Set([...paths, ...uses.map((use) => use.path)]);
    const elsewhere = places.filter(({ path }) => !shown.has(path));
    // Of a long file, only the lines around the claim are shown, and what an answer names if it fits.
    const here = [{ path: file.path, line }, ...places.filter(({ path }) => path === file.path)];
    const parts = [
      showAround(material.read, uses, quarter),
      showAround(material.read, elsewhere, quarter),
      ...(isLong ? [showAround(material.read, here, own)] : []),
    ];
    // What does not change comes first, so that the model reads it only once.
    return {
      blocks: [
        ...together.blocks,
        ...parts.flatMap((part) => part.blocks),
        ...(answers.length > 0 ? [showAnswers(answers)] : []),
      ],
      lines: new Map([...parts.flatMap((part) => [...part.byFile]), ...together.lines]),
    };
  };
  const hashes = new Map(material.files.map((other) => [other.path, other.hash]));

  const prevented: Prevented[] = [];
  for (const { finding, similar } of claims) {
    if (isAlone && similar.places.length === 0) continue;
    const { line, rule, title, detail, evidence } = finding;
    const shown = showFor(line, similar);
    // The file is not there any more, or not as it was.
    if (line > (shown.lines.get(file.path)?.length ?? 0)) continue;
    const task = [
      RECHECK_TASK,
      `The claim is about line ${line} of ${JSON.stringify(file.path)}: ${JSON.stringify(evidence)}`,
      `Claim: ${JSON.stringify(`${title}. ${detail}`)}`,
      ...judgingParts(strategy, { rule }),
      ...(similar.answers.length > 0 ? [ANSWERED_TASK] : []),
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

/** The lines where files that are too long to show use the one with the claim. */
function usesIn(
  { read }: ProjectMaterial,
  declaring: string,
  line: number,
  callers: readonly string[],
): { path: string; line: number }[] {
  const linesOf = (path: string) => (read(path) ?? '').split(/\r\n|\n|\r/);
  const declared = linesOf(declaring);
  return callers.flatMap((path) =>
    usesOf(declared, line, linesOf(path)).map((at) => ({ path, line: at })),
  );
}

/** The file, then those it is linked with, then others near it, as many as fit. */
function filesAround(
  material: ProjectMaterial,
  links: Links,
  path: string,
  room: number,
  sizeOf: SizeOf,
): string[] {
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
