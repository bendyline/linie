import { hash } from 'node:crypto';
import {
  type Assessment,
  type FileFinding,
  LinieError,
  type Severity,
  severityRank,
} from '@bendyline/linie';
import { z } from 'zod';
import { type Asker, SYSTEM, ask, fence, numberLines } from './ask.ts';
import {
  CONCERN_VERSION_PARTS,
  type Concern,
  ConcernSchema,
  asksForConcerns,
  changesConcerns,
  concernParts,
  optionalParts,
  secondLook,
  shapeConcerns,
  toFinding,
} from './concerns.ts';
import {
  type Links,
  type ProjectFile,
  type ProjectMaterial,
  linksOf,
  nearest,
  showFiles,
  sizesIn,
} from './material.ts';
import type { AiPort } from './port.ts';
import type { Reference } from './reference.ts';
import type { ResearchProject } from './research/project.ts';
import {
  Desk,
  type KeptTurns,
  investigateWithTools,
  researchVersionParts,
  writeReport,
} from './research/turns.ts';
import { type AssessStep, DEFAULT_STRATEGY, type Strategy, versionOf } from './strategy.ts';

/**
 * Looks at a project as a whole, in steps that build on each other: how it is
 * made, where data flows, who may do what, what could go wrong, and then
 * whether the code really allows it. A model never chooses what to read from
 * disk: it names files, and Linie shows the ones that exist.
 */

export interface AssessOptions {
  ai: AiPort;
  model: string;
  signal?: AbortSignal | undefined;
  onStep?: ((done: number, total: number) => void) | undefined;
  /** Returns an earlier answer to the same question, or asks and keeps the new one if it is usable. */
  remember<Answer>(
    key: string,
    work: () => Promise<Answer>,
    isUsable: (answer: Answer) => boolean,
  ): Promise<Answer>;
  strategy: Strategy;
  reference?: Reference | null | undefined;
  /** For answers that can be repeated. Only the benchmark sets it. */
  seed?: number | undefined;
  /** What the tools read, for a strategy that investigates with them. */
  research?: { project: ResearchProject; keep: KeptTurns } | undefined;
  /** What to start from instead of asking for it. */
  given?: Given | undefined;
}

type Steps = Pick<
  Assessment,
  | 'overview'
  | 'dataFlows'
  | 'access'
  | 'threats'
  | 'findings'
  | 'setAside'
  | 'failedSteps'
  | 'report'
  | 'research'
>;

const Paths = z.array(z.string()).max(6).describe('Paths exactly as listed.');

const OverviewSchema = z.object({
  summary: z.string().describe('What the project is for and how it works, in three sentences.'),
  components: z.array(z.object({ name: z.string(), purpose: z.string(), paths: Paths })).max(8),
  entryPoints: z
    .array(z.object({ path: z.string(), description: z.string() }))
    .max(12)
    .describe('Files where requests, messages, files or commands from outside arrive.'),
});
const DataFlowsSchema = z.object({
  flows: z
    .array(
      z.object({
        data: z.string(),
        from: z.string(),
        to: z.string(),
        paths: Paths,
        crossesTrustBoundary: z
          .boolean()
          .describe('True if less trusted data reaches a more trusted part.'),
      }),
    )
    .max(10),
});
const AccessSchema = z.object({
  summary: z.string().describe('How the project decides who may do what, in three sentences.'),
  mechanisms: z.array(z.object({ path: z.string(), description: z.string() })).max(8),
});
const ThreatsSchema = z.object({
  threats: z
    .array(
      z.object({
        title: z.string(),
        attacker: z.string().describe('Who it is, and what they can reach.'),
        scenario: z.string().describe('What they do, step by step, and what they gain.'),
        severity: z.enum(['low', 'medium', 'high', 'critical']),
        paths: z
          .array(z.string())
          .min(1)
          .max(4)
          .describe('The files to read to find out whether this is possible.'),
      }),
    )
    .max(8),
});
const InvestigationSchema = z.object({
  reasoning: z.string().describe('Follow the data through the files shown, in a few sentences.'),
  concerns: z
    .array(ConcernSchema.extend({ path: z.string().describe('The file the line is in.') }))
    .max(3)
    .describe('Empty when the code does not allow this.'),
});

const Text = z.string().max(4_000);
const GivenPaths = z.array(z.string().max(500)).max(6);

/**
 * What an assessment can be handed instead of asking a model: an overview, data flows, access and
 * threats, as a person or the benchmark wrote them down. It is shown to the model as data, and
 * only paths that exist are kept.
 */
export const GivenSchema = z.strictObject({
  overview: z
    .strictObject({
      summary: Text,
      components: z.array(z.strictObject({ name: Text, purpose: Text, paths: GivenPaths })).max(8),
      entryPoints: z.array(z.strictObject({ path: Text, description: Text })).max(12),
    })
    .optional(),
  dataFlows: z
    .array(
      z.strictObject({
        data: Text,
        from: Text,
        to: Text,
        paths: GivenPaths,
        crossesTrustBoundary: z.boolean(),
      }),
    )
    .max(10)
    .optional(),
  access: z
    .strictObject({
      summary: Text,
      mechanisms: z.array(z.strictObject({ path: Text, description: Text })).max(8),
    })
    .optional(),
  threats: z
    .array(
      z.strictObject({
        title: Text,
        attacker: Text,
        scenario: Text,
        severity: z.enum(['low', 'medium', 'high', 'critical']),
        paths: GivenPaths,
      }),
    )
    .max(50)
    .optional(),
});
export type Given = z.infer<typeof GivenSchema>;

const TASKS = {
  overview:
    'Task: describe how this project is built, for a reviewer who has never seen it. Use only paths that are listed. Leave out anything you would have to guess.',
  dataFlows:
    'Task: list how data from outside moves through this project, from where it arrives to where it is used. Start with the flows an attacker could influence. Use only paths that are listed.',
  access:
    'Task: explain how this project decides who may do what: how users or callers are identified, and where permissions are checked. Say so plainly if there is no such check. Use only paths that are listed.',
  threats:
    'Task: think like an attacker and list the most likely ways to abuse this project. Be specific to this project: name the component, the data you control and what you gain. Pick threats that reading a few files could confirm or rule out. Use only paths that are listed. Do not list generic advice.',
  investigate: `Task: find out whether the threat below is possible in the code shown.

- Follow the data from where it enters to where it is used, across the files.
- Report a concern only if the code shown allows the attack. Quote the line where it goes wrong, and name its file.
- If a check stops the attack, or the code shown does not settle it, report nothing.
- Copy each quote exactly, without the line number. A quote that is not in the file is thrown away.`,
};

const BundleSchema = z.object({
  flows: z
    .array(z.string())
    .max(12)
    .describe(
      'How data from outside moves through these files, one line for each way in, such as "routes.js: body.name -> store.js: save(name) -> file system".',
    ),
  concerns: z
    .array(ConcernSchema.extend({ path: z.string().describe('The file the line is in.') }))
    .max(10)
    .describe('Real security problems only. Empty when there are none.'),
});
const BUNDLE_TASK = `Task: these files work together. Report security problems that an attacker could really use.

- First write down how data from outside moves through the files, from where it enters to where it is used.
- Then look above all for what no single file shows: a check that one file relies on and no other makes, a route that is added before the check that should protect it, a stored value that is used later as if it were safe, an answer that reaches the wrong person.
- Report a problem only if the code shown proves it. Say what the attacker controls and what they gain, quote the line where it goes wrong, and name its file. Report each problem once.
- Code that checks or escapes its input correctly, here or in a file it calls, is not a problem. Do not report what might be wrong in files that are not shown.
- Copy each quote exactly, without the line number. A quote that is not in the file is thrown away.
- Most code has no such problem. An empty list is a good answer.`;
/** More than this is a large project. The most important files come first. */
const MAX_BUNDLES = 30;

const ASSUMPTION_TASK = `Task: one of these files relies on others to have checked something. Find out whether they did.

- Start with the other files shown, and follow what they hand to it. Data from outside is anything a visitor, a client or a stored setting can decide.
- Report a concern only if the code shown lets unchecked data reach the place that relies on the check. Quote the line where it goes wrong, and name its file.
- If every path shown makes the check, or the code shown does not settle it, report nothing.
- Copy each quote exactly, without the line number. A quote that is not in the file is thrown away.`;

/** A question shows at most this many files, so that each gets enough room. */
const MAX_SHOWN_FILES = 5;

const MAX_ANSWER_TOKENS = 2500;

const projectSettings = ({
  project,
  review: _review,
  recheck: _recheck,
  longCallers: _longCallers,
  answers: _answers,
  ...shared
}: Strategy) => ({ ...shared, ...project });

export function assessmentVersion(strategy: Strategy, reference: Reference | null = null): string {
  return versionOf(
    [
      SYSTEM,
      TASKS,
      DEFAULT_STRATEGY.project.materialChars,
      DEFAULT_STRATEGY.thinking,
      CONCERN_VERSION_PARTS,
      [OverviewSchema, DataFlowsSchema, AccessSchema, ThreatsSchema, InvestigationSchema].map(
        (schema) => z.toJSONSchema(schema),
      ),
      ...(strategy.project.checkAssumptions ? [ASSUMPTION_TASK] : []),
      ...(strategy.project.bundleChars > 0 ? [BUNDLE_TASK, z.toJSONSchema(BundleSchema)] : []),
      ...(strategy.project.investigate === 'tools' ? researchVersionParts() : []),
      ...optionalParts({ strategy, reference }),
    ],
    projectSettings(strategy),
    projectSettings(DEFAULT_STRATEGY),
  );
}

export async function assessProject(
  material: ProjectMaterial,
  options: AssessOptions,
): Promise<Steps> {
  const { ai, model, signal, seed, strategy, reference } = options;
  const { steps, materialChars, maxThreats, checkAssumptions } = strategy.project;
  const given = GivenSchema.parse(options.given ?? {});
  const asker: Asker = { ai, model, signal, seed, strategy, reference };
  const withTools = strategy.project.investigate === 'tools';
  if (withTools && !options.research) {
    throw new LinieError('This strategy investigates with tools, which need the project to read.');
  }
  const research =
    withTools && options.research
      ? {
          asker,
          desk: new Desk(options.research.project),
          keep: options.research.keep,
          remember: options.remember,
        }
      : undefined;
  const reports = research !== undefined && strategy.project.tools.includes('write_report');
  const takes = (name: AssessStep) => steps.includes(name);
  const known = new Map(material.files.map((file) => [file.path, file]));
  const real = (paths: readonly string[]) => [...new Set(paths)].filter((path) => known.has(path));
  const failedSteps: string[] = [];
  let done = 0;
  let total = 4;
  const finish = () => options.onStep?.(++done, total);
  options.onStep?.(done, total);

  /** Ask one question, unless the same one was answered before. */
  const step = async <Schema extends z.ZodType>(
    name: string,
    schema: Schema,
    task: string,
    blocks: readonly { introduction: string; text: string }[],
    fallback: z.infer<Schema>,
  ): Promise<z.infer<Schema>> => {
    signal?.throwIfAborted();
    const asked = changesConcerns(strategy) ? shapeConcerns(schema, strategy) : schema;
    const extra = asksForConcerns(schema) ? concernParts(strategy) : [];
    const answer = await options.remember(
      hash('sha256', JSON.stringify([name, model, task, blocks])),
      () =>
        ask(asker, {
          schema: asked,
          jsonSchema: z.toJSONSchema(asked),
          maxTokens: MAX_ANSWER_TOKENS,
          parts: [
            ...blocks.map((block) => fence(asker, block.introduction, block.text)),
            task,
            ...extra,
          ],
        }),
      (reply) => typeof reply !== 'string',
    );
    if (typeof answer !== 'string') return answer as z.infer<Schema>;
    failedSteps.push(name);
    return fallback;
  };
  const block = (introduction: string, value: unknown) => ({
    introduction,
    text: typeof value === 'string' ? value : JSON.stringify(value, null, 1),
  });

  const files = block(
    'These are its most important files.',
    listFiles(material.files, materialChars / 2),
  );

  let overview: Steps['overview'] = { summary: '', components: [], entryPoints: [] };
  if (given.overview) {
    overview = {
      summary: given.overview.summary,
      components: given.overview.components.map((item) => ({ ...item, paths: real(item.paths) })),
      entryPoints: given.overview.entryPoints.filter((item) => known.has(item.path)),
    };
  } else if (takes('overview')) {
    const answer = await step(
      'overview',
      OverviewSchema,
      TASKS.overview,
      [
        block('These are the folders of a software project.', material.folders.join('\n')),
        files,
        ...material.introductions.map(({ path, text }) =>
          block(`This is the start of ${JSON.stringify(path)}.`, text),
        ),
      ],
      overview,
    );
    overview = {
      summary: answer.summary,
      components: answer.components.map((item) => ({ ...item, paths: real(item.paths) })),
      entryPoints: answer.entryPoints.filter((item) => known.has(item.path)),
    };
  }
  finish();
  const summary = block('This is an overview of a software project.', overview);

  let dataFlows: Steps['dataFlows'] = [];
  if (given.dataFlows) {
    dataFlows = given.dataFlows.map((flow) => ({ ...flow, paths: real(flow.paths) }));
  } else if (takes('dataFlows')) {
    const answer = await step('data flows', DataFlowsSchema, TASKS.dataFlows, [summary, files], {
      flows: [],
    });
    dataFlows = answer.flows.map((flow) => ({ ...flow, paths: real(flow.paths) }));
  }
  finish();

  let access: Steps['access'] = { summary: '', mechanisms: [] };
  if (given.access) {
    access = {
      summary: given.access.summary,
      mechanisms: given.access.mechanisms.filter((item) => known.has(item.path)),
    };
  } else if (takes('access')) {
    const gates = material.files
      .filter((file) => file.capabilities.includes('authentication'))
      .map((file) => file.path);
    const answer = await step(
      'access',
      AccessSchema,
      TASKS.access,
      [summary, files, ...showFiles(material, gates.slice(0, 3), materialChars / 2).blocks],
      access,
    );
    access = {
      summary: answer.summary,
      mechanisms: answer.mechanisms.filter((item) => known.has(item.path)),
    };
  }
  finish();

  const { threats } = given.threats
    ? { threats: given.threats }
    : strategy.project.threats
      ? await step(
          'threats',
          ThreatsSchema,
          TASKS.threats,
          [
            summary,
            ...(dataFlows.length > 0
              ? [block('This is how data moves through it.', dataFlows)]
              : []),
            ...(access.summary ? [block('This is how it decides who may do what.', access)] : []),
            files,
          ],
          { threats: [] },
        )
      : { threats: [] };
  finish();

  const graph = linksOf(material.files);
  const bundles = bundleFiles(material, graph, strategy.project.bundleChars);
  const candidates: Threat[] = [
    ...threats
      .map((threat) => ({ ...threat, paths: withNeighbors(real(threat.paths), graph) }))
      .sort((a, b) => severityRank(b.severity) - severityRank(a.severity))
      .slice(0, maxThreats),
    ...(checkAssumptions ? assumptions(material.files, graph).slice(0, maxThreats) : []),
  ];
  total += candidates.length + bundles.length + (reports ? 1 : 0);

  const findings: Steps['findings'] = [];
  const setAside: Steps['setAside'] = [];
  const addAll = (more: Steps['findings']) => {
    for (const finding of more) {
      const isKnown = findings.some(
        (other) =>
          other.path === finding.path && other.line === finding.line && other.rule === finding.rule,
      );
      if (!isKnown) findings.push(finding);
    }
  };
  for (const paths of bundles) {
    const shown = showFiles(material, paths, strategy.project.bundleChars);
    const { concerns } = await step(
      `files together: ${paths[0]}`,
      BundleSchema,
      BUNDLE_TASK,
      shown.blocks,
      { flows: [], concerns: [] },
    );
    const confirmed = await confirm(concerns, shown, known, asker, options);
    addAll(confirmed.findings);
    setAside.push(...confirmed.setAside);
    finish();
  }

  const judged: Steps['threats'] = [];
  for (const threat of candidates) {
    signal?.throwIfAborted();
    const result = research
      ? await investigateWithTools(research, threat, overview.summary)
      : await investigate(material, known, threat, asker, options, step);
    addAll(result.findings);
    setAside.push(...result.setAside);
    const { task: _task, ...shown } = threat;
    judged.push({ ...shown, outcome: result.outcome });
    finish();
  }

  let report: Steps['report'] = [];
  if (research && reports) {
    signal?.throwIfAborted();
    report = await writeReport(research, { overview, threats: judged, findings });
    if (report.length === 0) failedSteps.push('report');
    finish();
  }
  const desk = research?.desk;
  return {
    overview,
    dataFlows,
    access,
    threats: judged,
    findings,
    setAside,
    failedSteps,
    report,
    research: desk
      ? {
          turns: desk.turns,
          calls: desk.calls,
          failedCalls: desk.failedCalls,
          read: [...desk.read],
        }
      : null,
  };
}

interface Threat {
  title: string;
  attacker: string;
  scenario: string;
  severity: Severity;
  paths: string[];
  /** What to ask instead of whether the threat is possible. */
  task?: string;
}

/**
 * Groups of files that import each other, as many as fit in one question. Every file is in at
 * least one group with the files next to it. One that many others use can be in several.
 */
function bundleFiles(material: ProjectMaterial, links: Links, room: number): string[][] {
  if (room === 0) return [];
  const sizeOf = sizesIn(material);
  const left = new Set(material.files.map((file) => file.path));
  const bundles: string[][] = [];
  for (const { path: first } of material.files) {
    if (!left.delete(first) || sizeOf(first) === Number.POSITIVE_INFINITY) continue;
    if (bundles.length === MAX_BUNDLES) break;
    const bundle = nearest(first, links, room, sizeOf);
    for (const path of bundle) left.delete(path);
    bundles.push(bundle);
  }
  return bundles;
}

/** The files, and those that call them or that they call, as far as there is room. */
function withNeighbors(paths: string[], links: Links): string[] {
  const near = (pick: 'imports' | 'importedBy') =>
    paths.flatMap((path) => links.get(path)?.[pick] ?? []);
  const all = [...new Set([...paths, ...near('importedBy'), ...near('imports')])];
  return all.slice(0, Math.max(paths.length, MAX_SHOWN_FILES));
}

/** What files rely on, as threats to look into: that the files that call them do not live up to it. */
function assumptions(files: readonly ProjectFile[], links: Links): Threat[] {
  return files.flatMap(({ path, assumes }) => {
    const callers = links.get(path)?.importedBy ?? [];
    if (!assumes || callers.length === 0) return [];
    return [
      {
        title: `Callers of ${path} may not check what it relies on`,
        attacker: 'Whoever decides what the callers hand over.',
        scenario: assumes,
        severity: 'medium' as const,
        paths: withNeighbors([path, ...callers.slice(0, MAX_SHOWN_FILES - 1)], links),
        task: `${ASSUMPTION_TASK}\n\nWhat ${JSON.stringify(path)} relies on, as an earlier reviewer wrote it down: ${JSON.stringify(assumes)}`,
      },
    ];
  });
}

type Step = <Schema extends z.ZodType>(
  name: string,
  schema: Schema,
  task: string,
  blocks: readonly { introduction: string; text: string }[],
  fallback: z.infer<Schema>,
) => Promise<z.infer<Schema>>;

/** Read the files a threat is about, and look for proof. */
async function investigate(
  material: ProjectMaterial,
  known: ReadonlyMap<string, ProjectFile>,
  threat: Threat,
  asker: Asker,
  options: AssessOptions,
  step: Step,
): Promise<{
  outcome: Assessment['threats'][number]['outcome'];
  findings: Steps['findings'];
  setAside: Steps['setAside'];
}> {
  const shown = showFiles(material, threat.paths, options.strategy.project.materialChars);
  const unchecked = { outcome: 'could not be checked' as const, findings: [], setAside: [] };
  if (shown.blocks.length === 0) return unchecked;
  const { title, attacker, scenario } = threat;
  const task =
    threat.task ??
    `${TASKS.investigate}\n\nThreat: ${JSON.stringify({ title, attacker, scenario })}`;
  const failed = { reasoning: '', concerns: [] };
  const name = `investigate: ${title}`;
  const answer = await step(name, InvestigationSchema, task, shown.blocks, failed);
  if (answer === failed) return unchecked;

  const { findings, unanswered, setAside } = await confirm(
    answer.concerns,
    shown,
    known,
    asker,
    options,
  );
  const otherwise = unanswered ? 'could not be checked' : 'not found in the code';
  return { outcome: findings.length > 0 ? 'confirmed' : otherwise, findings, setAside };
}

/** Keep the concerns that quote their file correctly and hold up to a second look. */
async function confirm(
  concerns: readonly (Concern & { path: string })[],
  shown: ReturnType<typeof showFiles>,
  known: ReadonlyMap<string, ProjectFile>,
  asker: Asker,
  options: AssessOptions,
): Promise<{ findings: Steps['findings']; unanswered: boolean; setAside: Steps['setAside'] }> {
  const findings: Steps['findings'] = [];
  const setAside: Steps['setAside'] = [];
  let unanswered = false;
  for (const concern of concerns) {
    const lines = shown.lines.get(concern.path);
    const file = known.get(concern.path);
    if (!lines || !file) continue;
    const { finding, line } = toFinding(concern, lines);
    const { rule, title } = finding;
    const aside = (why: string) =>
      setAside.push({ path: file.path, line: finding.line, rule, title, why });
    if (line === null) {
      aside('quote not in file');
      continue;
    }
    if (concern.holds === false) {
      aside('withdrawn');
      continue;
    }
    const judged = await options.remember(
      hash('sha256', JSON.stringify(['judgement', asker.model, shown.blocks, finding])),
      () =>
        secondLook(asker, {
          material: shown.blocks
            .map((block) => fence(asker, block.introduction, block.text))
            .join('\n\n'),
          shown: [...shown.lines.values()].flat(),
          finding,
          path: concern.path,
          isProject: true,
        }),
      (reply) => reply.kept !== null || reply.why !== 'no usable answer',
    );
    if (judged.kept) findings.push({ ...judged.kept, path: file.path, file: file.hash });
    else {
      aside(judged.why);
      if (judged.why === 'no usable answer') unanswered = true;
    }
  }
  return { findings, unanswered, setAside };
}

/** One line for each file, as many as fit. */
function listFiles(files: readonly ProjectFile[], room: number): string {
  const lines: string[] = [];
  let size = 0;
  for (const file of files) {
    const { path, purpose, untrustedInput, capabilities, assumes, passesOn, imports } = file;
    const facts = [
      purpose?.slice(0, 160),
      untrustedInput &&
        untrustedInput !== 'none' &&
        `outside data: ${untrustedInput.slice(0, 120)}`,
      !purpose && capabilities.length > 0 && `uses ${capabilities.join(', ')}`,
      assumes && `relies on: ${assumes.slice(0, 200)}`,
      passesOn && `passes on unchecked: ${passesOn.slice(0, 200)}`,
      imports.length > 0 && `imports ${imports.slice(0, 8).join(', ')}`,
    ].filter(Boolean);
    const line = `${path}${facts.length > 0 ? ` - ${facts.join('; ')}` : ''}`;
    size += line.length;
    if (size > room) break;
    lines.push(line);
  }
  return lines.join('\n');
}
