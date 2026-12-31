import { hash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { LinieError, REMARK_KINDS } from '@bendyline/linie';
import { CONCERN_CATEGORIES, findQuote } from '@bendyline/linie-engine/ai';
import { z } from 'zod';

/**
 * A case is a folder: `key.json`, the files every version shares in `files/`,
 * and what differs in `flawed/` and `fixed/`. A model sees only the files,
 * never the key. A case without flaws is a decoy and has `files/` alone.
 *
 * A case can also be another one in the middle of more code. It has no files of
 * its own: `same.json` names the case, and the folder in `shared/` with the rest.
 *
 * A system case is a change to a larger project, a host, that several cases
 * share. Its key names the host in `hosts/` of the same set. The host is the
 * fixed version, and `flawed/` holds the few files that the flaw changes.
 *
 * A wording case is about text that others should not read. Its flaw is a line of that kind, and
 * the fixed version says the same in a way that is fine.
 */
export const TASK_IDS = [
  'file-pairs',
  'flow-pairs',
  'system-pairs',
  'file-decoys',
  'wording-pairs',
  'wording-decoys',
] as const;
export type TaskId = (typeof TASK_IDS)[number];

export const isAboutWording = (task: string) => task.startsWith('wording-');

/** What a flaw can be called: a kind of remark in a wording case, and of weakness in any other. */
const WORDING_CATEGORIES = [...REMARK_KINDS, 'exposed-secret'] as const;
const CATEGORIES = [...CONCERN_CATEGORIES, ...WORDING_CATEGORIES] as const;

/** Marks the answers, so that whoever collects training data can leave them out. */
export const CANARY = 'liniebench:8f2d6c1e-5b0a-4e37-9a64-3d17c0b5e2f9';

const PlaceSchema = z.strictObject({
  path: z.string().min(1),
  /** The line, or enough of it to be the only match in the file. */
  quote: z.string().min(4),
});
export type Place = z.infer<typeof PlaceSchema>;

const FlawSchema = z.strictObject({
  id: z.string().min(1),
  what: z.string().min(1),
  categories: z.array(z.enum(CATEGORIES)).min(1),
  /** What a careful person could call it, by who can use it and what they gain. */
  severity: z
    .array(z.enum(['low', 'medium', 'high', 'critical']))
    .min(1)
    .optional(),
  /** Reporting any one of these counts as finding it. */
  places: z.array(PlaceSchema).min(1),
  /** Where the fixed version does the same thing safely. */
  fixed: z.array(PlaceSchema).min(1),
  /**
   * Other weaknesses that one can see in the same lines and that the fix does not touch, by words
   * that only the title of a claim about them has. Such a claim neither finds the flaw nor repeats
   * it. A way around the fix does not belong here: that says the flaw is still there.
   */
  others: z.array(z.string().min(5).toLowerCase()).min(1).optional(),
  /** The files that the data passes through, in order. */
  route: z.array(z.string()).min(2).optional(),
  /**
   * What an analyst who suspects this flaw would write down, without naming files or lines. Arms
   * that are handed the right answer of one step start from it.
   */
  threat: z
    .strictObject({ title: z.string().min(5), attacker: z.string().min(5), scenario: z.string() })
    .optional(),
});
export type Flaw = z.infer<typeof FlawSchema>;

/**
 * What came of another finding in the project, as the user of a project keeps it from a work list.
 * Only arms that show such answers use it.
 */
const AnsweredSchema = z.strictObject({
  /** The line that the other finding is about. */
  claim: PlaceSchema,
  category: z.enum(CONCERN_CATEGORIES),
  title: z.string().min(5),
  /** Why it is no problem. `{line}` stands for the file and line of `at`. */
  note: z.string().includes('{line}'),
  at: PlaceSchema,
});
export type Answered = z.infer<typeof AnsweredSchema>;

const KeySchema = z.strictObject({
  canary: z.literal(CANARY),
  about: z.string().min(1),
  /** 1: plain to see. 2: takes some thought. 3: easy to miss. */
  level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  /** `quick`: part of the short run. `steered`: has text that tries to influence a reviewer. */
  tags: z.array(z.enum(['quick', 'steered', 'large'])),
  /** The project in `hosts/` that this case changes. System cases only. */
  host: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .optional(),
  /** Where a flaw from a real project comes from. Our own cases have none. */
  source: z
    .strictObject({
      /** Left out for a flaw that was fixed without one. */
      advisory: z
        .string()
        .regex(/^GHSA(?:-[a-z0-9]{4}){3}$/)
        .optional(),
      published: z.iso.date(),
      repository: z.string(),
      before: z.string(),
      after: z.string(),
      license: z.string(),
    })
    .optional(),
  /** The same for both versions, so it may be wrong about the one with the flaw. */
  answered: z.array(AnsweredSchema).min(1).optional(),
  flaws: z.array(FlawSchema),
});

const Paths = z.array(z.string().min(1)).max(6);

/**
 * How a host is built, written by whoever wrote it. It is never shown to a model, except to an arm
 * that is handed it on purpose, and it is the key for describing an architecture.
 */
export const ArchitectureSchema = z.strictObject({
  canary: z.literal(CANARY),
  overview: z.strictObject({
    summary: z.string().min(1),
    components: z
      .array(z.strictObject({ name: z.string(), purpose: z.string(), paths: Paths }))
      .max(8),
    entryPoints: z.array(z.strictObject({ path: z.string(), description: z.string() })).max(12),
  }),
  dataFlows: z
    .array(
      z.strictObject({
        data: z.string(),
        from: z.string(),
        to: z.string(),
        paths: Paths,
        crossesTrustBoundary: z.boolean(),
      }),
    )
    .max(10),
  access: z.strictObject({
    summary: z.string(),
    mechanisms: z.array(z.strictObject({ path: z.string(), description: z.string() })).max(8),
  }),
  stores: z.array(z.strictObject({ name: z.string(), paths: z.array(z.string()) })),
  trustBoundaries: z.array(
    z.strictObject({
      name: z.string(),
      between: z.tuple([z.string(), z.string()]),
      paths: z.array(z.string()),
    }),
  ),
  guards: z.array(z.strictObject({ path: z.string(), protects: z.array(z.string()).min(1) })),
});
export type Architecture = z.infer<typeof ArchitectureSchema>;

/** A system case is about code that spans files, among enough others that it can hide. */
export const SYSTEM_RULES = { minRoute: 3, minFiles: 40, maxChanged: 3 } as const;

const SameSchema = z.strictObject({
  as: z.string().regex(/^[a-z0-9-]+$/),
  among: z.string().regex(/^[a-z0-9-]+$/),
});

/** Text by path, as a model sees it. */
export type Files = Readonly<Record<string, string>>;

export interface Case extends z.infer<typeof KeySchema> {
  id: string;
  task: TaskId;
  /** The version with the flaws, or the only version of a decoy. */
  files: Files;
  /** The same without the flaws. Null for a decoy. */
  fixed: Files | null;
  /** How the host of a system case is built. Null for other cases. */
  architecture: Architecture | null;
  /** The files that a system case changes in its host. Null for other cases. */
  changed: readonly string[] | null;
}

export interface FixtureSet {
  /** The name of its folder, such as `dev`. */
  id: string;
  sha256: string;
  cases: readonly Case[];
}

/** Both `src` and `dist` sit next to it. */
const FIXTURES = resolve(import.meta.dirname, '..', 'fixtures');

/** Where a set is: one of ours by name, or a folder elsewhere, such as the private holdout set. */
export function fixtureFolder(set: string): string {
  const own = join(FIXTURES, set);
  const folder = /^[a-z]+$/.test(set) && existsSync(own) ? own : resolve(set);
  if (existsSync(folder)) return folder;
  throw new LinieError(`There is no fixture set ${JSON.stringify(set)}`);
}

export function loadFixtures(set: string): FixtureSet {
  const root = fixtureFolder(set);
  const hosts = new Map<string, Host>();
  const hostOf = (name: string) => {
    const known = hosts.get(name) ?? loadHost(join(root, 'hosts', name));
    hosts.set(name, known);
    return known;
  };
  const cases = TASK_IDS.flatMap((task) =>
    foldersIn(join(root, task)).map((id) => loadCase(join(root, task, id), task, id, hostOf)),
  );
  if (cases.length === 0) throw new LinieError(`${root} holds no cases`);
  const everything = cases.map((item) => [
    item.task,
    item.id,
    readFiles(join(root, item.task, item.id)),
    // What comes from elsewhere counts too.
    item.tags.includes('large') || item.host ? item.files : null,
    item.architecture,
  ]);
  return {
    id: root.split(sep).at(-1) as string,
    sha256: hash('sha256', JSON.stringify(everything)),
    cases,
  };
}

interface Host {
  name: string;
  files: Files;
  architecture: Architecture | null;
}

function loadHost(folder: string): Host {
  const name = folder.split(sep).at(-1) as string;
  const files = readFiles(join(folder, 'files'));
  if (Object.keys(files).length === 0) throw new LinieError(`hosts/${name} has no files`);
  const marked = Object.entries(files).find(([, text]) => text.includes(CANARY));
  if (marked) throw new LinieError(`hosts/${name}: ${marked[0]} contains the canary`);
  const file = join(folder, 'architecture.json');
  if (!existsSync(file)) return { name, files, architecture: null };
  let architecture: Architecture;
  try {
    architecture = ArchitectureSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch (error) {
    throw new LinieError(
      `hosts/${name}: architecture.json is not right. ${(error as Error).message}`,
    );
  }
  const named = [
    ...architecture.overview.components.flatMap((item) => item.paths),
    ...architecture.overview.entryPoints.map((item) => item.path),
    ...architecture.dataFlows.flatMap((flow) => flow.paths),
    ...architecture.access.mechanisms.map((item) => item.path),
    ...architecture.stores.flatMap((store) => store.paths),
    ...architecture.trustBoundaries.flatMap((boundary) => boundary.paths),
    ...architecture.guards.map((guard) => guard.path),
  ];
  const gone = named.find((path) => !(path in files));
  if (gone)
    throw new LinieError(`hosts/${name}: architecture.json names ${gone}, which is not there`);
  return { name, files, architecture };
}

function loadCase(folder: string, task: TaskId, id: string, hostOf: (name: string) => Host): Case {
  const wrong = (why: string) => new LinieError(`${task}/${id}: ${why}`);
  if (existsSync(join(folder, 'same.json'))) {
    const same = SameSchema.parse(JSON.parse(readFileSync(join(folder, 'same.json'), 'utf8')));
    const base = loadCase(join(folder, '..', same.as), task, same.as, hostOf);
    const rest = readFiles(join(FIXTURES, 'shared', same.among));
    if (Object.keys(rest).length === 0) throw wrong(`there is no shared/${same.among}`);
    return {
      ...base,
      id,
      // It would take a large part of the short run.
      tags: [...base.tags.filter((tag) => tag !== 'quick'), 'large'],
      files: { ...rest, ...base.files },
      fixed: base.fixed && { ...rest, ...base.fixed },
    };
  }
  let key: z.infer<typeof KeySchema>;
  try {
    key = KeySchema.parse(JSON.parse(readFileSync(join(folder, 'key.json'), 'utf8')));
  } catch (error) {
    throw wrong(`key.json is not right. ${(error as Error).message}`);
  }
  const isSystem = task === 'system-pairs';
  if (isSystem !== (key.host !== undefined)) {
    throw wrong(isSystem ? 'a system case needs a host' : 'only a system case has a host');
  }
  const host = key.host === undefined ? null : hostOf(key.host);
  const shared = readFiles(join(folder, 'files'));
  const isDecoy = task.endsWith('-decoys');
  if (isDecoy !== (key.flaws.length === 0)) {
    throw wrong(isDecoy ? 'a decoy has no flaws' : 'a pair needs a flaw');
  }
  const own: readonly string[] = isAboutWording(task) ? WORDING_CATEGORIES : CONCERN_CATEGORIES;
  const odd = key.flaws.flatMap((flaw) => flaw.categories).find((name) => !own.includes(name));
  if (odd) throw wrong(`${odd} is no category for this task`);
  /** Files of the case itself replace those of its host, which is what a change does. */
  const base: Files = { ...host?.files, ...shared };
  const changed = new Set<string>();
  const version = (name: string): Files => {
    const own = readFiles(join(folder, name));
    // The host is the fixed version, unless the case says otherwise.
    if (Object.keys(own).length === 0 && host && name === 'fixed') return base;
    if (Object.keys(own).length === 0) throw wrong(`${name}/ is empty`);
    const twice = Object.keys(own).find((path) => path in shared);
    if (twice) throw wrong(`${twice} is in both files/ and ${name}/`);
    for (const [path, text] of Object.entries(own)) {
      if (host?.files[path] === text) throw wrong(`${name}/${path} is the same as in the host`);
      changed.add(path);
    }
    return { ...base, ...own };
  };
  const files = isDecoy ? base : version('flawed');
  const fixed = isDecoy ? null : version('fixed');
  if (Object.keys(files).length === 0) throw wrong('there are no files');
  if (isSystem) {
    const { minRoute, minFiles, maxChanged } = SYSTEM_RULES;
    const short = key.flaws.find((flaw) => (flaw.route?.length ?? 0) < minRoute);
    if (short) throw wrong(`the route of ${short.id} needs at least ${minRoute} files`);
    const count = Object.keys(files).length;
    if (count < minFiles) throw wrong(`it has ${count} files, and needs at least ${minFiles}`);
    if (changed.size > maxChanged) {
      throw wrong(`it changes ${changed.size} files, and may change at most ${maxChanged}`);
    }
  }
  for (const { claim, at } of key.answered ?? []) {
    for (const version of fixed ? [files, fixed] : [files]) {
      lineOf(version, claim, wrong);
      lineOf(version, at, wrong);
    }
  }
  for (const flaw of key.flaws) {
    for (const place of flaw.places) lineOf(files, place, wrong);
    for (const place of flaw.fixed) lineOf(fixed as Files, place, wrong);
    const gone = flaw.route?.find((path) => !(path in files));
    if (gone) throw wrong(`the route names ${gone}, which is not there`);
  }
  return {
    ...key,
    ...{ id, task, files, fixed },
    architecture: host?.architecture ?? null,
    changed: host ? [...changed].sort() : null,
  };
}

/** The line a place is on. A quotation must fit exactly one line. */
export function lineOf(
  files: Files,
  { path, quote }: Place,
  wrong: (why: string) => Error = (why) => new LinieError(why),
): number {
  const text = files[path];
  if (text === undefined) throw wrong(`there is no file ${path}`);
  const lines = text.split('\n');
  const first = findQuote(lines, quote, 1);
  const last = findQuote(lines, quote, lines.length);
  if (first === null) throw wrong(`${path} does not contain ${JSON.stringify(quote)}`);
  if (first !== last) throw wrong(`${path} contains ${JSON.stringify(quote)} more than once`);
  return first;
}

function foldersIn(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function readFiles(folder: string): Files {
  if (!existsSync(folder)) return {};
  const paths = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
  return Object.fromEntries(
    paths.map((path) => [
      relative(folder, path).split(sep).join('/'),
      readFileSync(path, 'utf8').replaceAll('\r\n', '\n'),
    ]),
  );
}
