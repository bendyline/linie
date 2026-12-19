import { hash } from 'node:crypto';
import { type Assessment, type FileFinding, type Severity, severityRank } from '@bendyline/linie';
import { z } from 'zod';
import { type Asker, SYSTEM, ask, fence, numberLines } from './ask.ts';
import { CONCERN_VERSION_PARTS, ConcernSchema, secondLook, toFinding } from './concerns.ts';
import type { AiPort } from './port.ts';
import { type AssessStep, DEFAULT_STRATEGY, type Strategy, versionOf } from './strategy.ts';

/**
 * Looks at a project as a whole, in steps that build on each other: how it is
 * made, where data flows, who may do what, what could go wrong, and then
 * whether the code really allows it. A model never chooses what to read from
 * disk: it names files, and Linie shows the ones that exist.
 */

export interface ProjectFile {
  path: string;
  /** Content hash. */
  hash: string;
  lines: number;
  capabilities: readonly string[];
  /** From an earlier file review, when there was one. */
  purpose: string | null;
  untrustedInput: string | null;
  /** From `contracts` notes. */
  assumes: string | null;
  passesOn: string | null;
  /** Files of the project that it imports. Empty unless the strategy asks for links. */
  imports: readonly string[];
}

export interface ProjectMaterial {
  /** Most important first. */
  files: readonly ProjectFile[];
  /** Folder names with how many files they hold. */
  folders: readonly string[];
  /** Short texts that introduce the project, such as its readme and manifest. */
  introductions: readonly { path: string; text: string }[];
  read(path: string): string | null;
}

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
  /** For answers that can be repeated. Only the benchmark sets it. */
  seed?: number | undefined;
}

type Steps = Pick<
  Assessment,
  'overview' | 'dataFlows' | 'access' | 'threats' | 'findings' | 'failedSteps'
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

const ASSUMPTION_TASK = `Task: one of these files relies on others to have checked something. Find out whether they did.

- Start with the other files shown, and follow what they hand to it. Data from outside is anything a visitor, a client or a stored setting can decide.
- Report a concern only if the code shown lets unchecked data reach the place that relies on the check. Quote the line where it goes wrong, and name its file.
- If every path shown makes the check, or the code shown does not settle it, report nothing.
- Copy each quote exactly, without the line number. A quote that is not in the file is thrown away.`;
/** A question shows at most this many files, so that each gets enough room. */
const MAX_SHOWN_FILES = 5;

const MAX_ANSWER_TOKENS = 2500;

const projectSettings = ({ project, review: _, ...shared }: Strategy) => ({
  ...shared,
  ...project,
});

export function assessmentVersion(strategy: Strategy): string {
  return versionOf(
    [
      SYSTEM,
      TASKS,
      DEFAULT_STRATEGY.project.materialChars,
      CONCERN_VERSION_PARTS,
      [OverviewSchema, DataFlowsSchema, AccessSchema, ThreatsSchema, InvestigationSchema].map(
        (schema) => z.toJSONSchema(schema),
      ),
      ...(strategy.project.checkAssumptions ? [ASSUMPTION_TASK] : []),
    ],
    projectSettings(strategy),
    projectSettings(DEFAULT_STRATEGY),
  );
}

export async function assessProject(
  material: ProjectMaterial,
  options: AssessOptions,
): Promise<Steps> {
  const { ai, model, signal, seed, strategy } = options;
  const { steps, materialChars, maxThreats, checkAssumptions } = strategy.project;
  const asker: Asker = { ai, model, signal, seed, strategy };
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
    const answer = await options.remember(
      hash('sha256', JSON.stringify([name, model, task, blocks])),
      () =>
        ask(asker, {
          schema,
          jsonSchema: z.toJSONSchema(schema),
          maxTokens: MAX_ANSWER_TOKENS,
          parts: [...blocks.map((block) => fence(asker, block.introduction, block.text)), task],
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
  if (takes('overview')) {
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
  if (takes('dataFlows')) {
    const answer = await step('data flows', DataFlowsSchema, TASKS.dataFlows, [summary, files], {
      flows: [],
    });
    dataFlows = answer.flows.map((flow) => ({ ...flow, paths: real(flow.paths) }));
  }
  finish();

  let access: Steps['access'] = { summary: '', mechanisms: [] };
  if (takes('access')) {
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

  const { threats } = await step(
    'threats',
    ThreatsSchema,
    TASKS.threats,
    [
      summary,
      ...(dataFlows.length > 0 ? [block('This is how data moves through it.', dataFlows)] : []),
      ...(access.summary ? [block('This is how it decides who may do what.', access)] : []),
      files,
    ],
    { threats: [] },
  );
  finish();

  const graph = linksOf(material.files);
  const candidates: Threat[] = [
    ...threats
      .map((threat) => ({ ...threat, paths: withNeighbors(real(threat.paths), graph) }))
      .sort((a, b) => severityRank(b.severity) - severityRank(a.severity))
      .slice(0, maxThreats),
    ...(checkAssumptions ? assumptions(material.files, graph).slice(0, maxThreats) : []),
  ];
  total += candidates.length;

  const findings: Steps['findings'] = [];
  const judged: Steps['threats'] = [];
  for (const threat of candidates) {
    const result = await investigate(material, known, threat, asker, options, step);
    for (const finding of result.findings) {
      const isKnown = findings.some(
        (other) =>
          other.path === finding.path && other.line === finding.line && other.rule === finding.rule,
      );
      if (!isKnown) findings.push(finding);
    }
    const { task: _task, ...shown } = threat;
    judged.push({ ...shown, outcome: result.outcome });
    finish();
  }
  return { overview, dataFlows, access, threats: judged, findings, failedSteps };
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

type Links = ReadonlyMap<string, { imports: readonly string[]; importedBy: readonly string[] }>;

function linksOf(files: readonly ProjectFile[]): Links {
  return new Map(
    files.map(({ path, imports }) => [
      path,
      {
        imports,
        importedBy: files.filter((other) => other.imports.includes(path)).map(({ path }) => path),
      },
    ]),
  );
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
): Promise<{ outcome: Assessment['threats'][number]['outcome']; findings: Steps['findings'] }> {
  const shown = showFiles(material, threat.paths, options.strategy.project.materialChars);
  if (shown.blocks.length === 0) return { outcome: 'could not be checked', findings: [] };
  const { title, attacker, scenario } = threat;
  const task =
    threat.task ??
    `${TASKS.investigate}\n\nThreat: ${JSON.stringify({ title, attacker, scenario })}`;
  const failed = { reasoning: '', concerns: [] };
  const name = `investigate: ${title}`;
  const answer = await step(name, InvestigationSchema, task, shown.blocks, failed);
  if (answer === failed) return { outcome: 'could not be checked', findings: [] };

  const findings: Steps['findings'] = [];
  let unanswered = false;
  for (const concern of answer.concerns) {
    const lines = shown.lines.get(concern.path);
    const file = known.get(concern.path);
    if (!lines || !file) continue;
    const { finding, line } = toFinding(concern, lines);
    if (line === null) continue;
    const why = await options.remember(
      hash('sha256', JSON.stringify(['second look', asker.model, shown.blocks, finding])),
      () =>
        secondLook(asker, {
          material: shown.blocks
            .map((block) => fence(asker, block.introduction, block.text))
            .join('\n\n'),
          shown: [...shown.lines.values()].flat(),
          finding,
          path: concern.path,
        }),
      (reply) => reply !== 'no usable answer',
    );
    if (why === 'no usable answer') unanswered = true;
    if (why) continue;
    const confirmed: FileFinding = { ...finding, confidence: 'medium' };
    findings.push({ ...confirmed, path: file.path, file: file.hash });
  }
  const otherwise = unanswered ? 'could not be checked' : 'not found in the code';
  return { outcome: findings.length > 0 ? 'confirmed' : otherwise, findings };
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

/** Files with line numbers, sharing the room between them. */
function showFiles(material: ProjectMaterial, paths: readonly string[], room: number) {
  const blocks: { introduction: string; text: string }[] = [];
  const lines = new Map<string, readonly string[]>();
  const readable = paths.flatMap((path) => {
    const text = material.read(path);
    return text === null ? [] : [{ path, all: text.split(/\r\n|\n|\r/) }];
  });
  for (const { path, all } of readable) {
    let size = 0;
    const end = all.findIndex((line) => {
      size += line.length + 6;
      return size > room / readable.length;
    });
    const part = end === -1 ? all : all.slice(0, end);
    if (part.length === 0) continue;
    const rest = part.length < all.length ? ` It shows the first ${part.length} lines.` : '';
    blocks.push({
      introduction: `This is the file ${JSON.stringify(path)}.${rest}`,
      text: numberLines(part),
    });
    lines.set(path, part);
  }
  return { blocks, lines };
}
