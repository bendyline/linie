#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type ParseArgsConfig, parseArgs } from 'node:util';
import { LinieError } from '@bendyline/linie';
import { Engine } from '@bendyline/linie-engine';
import { z } from 'zod';
import { ARMS, PRODUCT, findArm } from './arms.ts';
import { contextWindow, createEndpointPort } from './endpoint-port.ts';
import { type Case, type FixtureSet, TASK_IDS, loadFixtures } from './fixtures.ts';
import { runLocal } from './local.ts';
import { describePack } from './pack.ts';
import { findReference } from './reference.ts';
import { runPack } from './run.ts';

const USAGE = `Liniebench measures how well models, and ways to use them, review code for security.

  check [--set <set>]
      Check every case: the key fits the files, and a flaw has a fixed version.

  local --models <id,...> [--arms <id,...>] [--trials <n>] [--parallel <n>] [--label <name>]
      [--answers <folder>]
      Compare arms on models that Linie has, or on one behind --endpoint. No judge.
      Several cases at once are faster, but then the minutes include waiting.

  matrix <plan.json> [--answers <folder>]
      Run every part of a plan, one after the other, each with its own summary. A plan that is
      stopped continues where it was, as kept answers are not asked again.

local and matrix keep answers in runs/answers, a folder for each model, and every run shares
them: a question is asked once. After a model or its engine changes, name another folder.

  describe [--set <set>]
      Print what can be run, as JSON, for a harness.

  run --endpoint <url> --model <id> --out-dir <folder> [--arm <id>] [--trial <n>] [--seed <n>]
      [--answers <folder>]
      Run cases for a harness. A token for the endpoint goes in LINIEBENCH_ENDPOINT_TOKEN.
      With a folder for answers, arms that ask a model the same question share its answer.

Arms that use the security reference take it from the desktop build, or from the folder in
LINIEBENCH_REFERENCE.

local and run also take --tasks, --cases and --tags to run fewer cases.
A set is dev (the default for check and local), test, or a folder elsewhere.
Arms:
${ARMS.map(({ id, label }) => `  ${id.padEnd(20)}${label}`).join('\n')}
`;

const OPTIONS = {
  set: { type: 'string' },
  tasks: { type: 'string' },
  cases: { type: 'string' },
  tags: { type: 'string' },
  endpoint: { type: 'string' },
  model: { type: 'string' },
  models: { type: 'string' },
  arm: { type: 'string' },
  arms: { type: 'string' },
  trial: { type: 'string' },
  trials: { type: 'string' },
  parallel: { type: 'string' },
  seed: { type: 'string' },
  label: { type: 'string' },
  'out-dir': { type: 'string' },
  answers: { type: 'string' },
  /** Accepted for the harness. Nothing in a case depends on the date. */
  now: { type: 'string' },
  help: { type: 'boolean' },
} satisfies ParseArgsConfig['options'];

const RUNS = resolve(import.meta.dirname, '..', 'runs');
const token = process.env.LINIEBENCH_ENDPOINT_TOKEN?.trim() || undefined;

const { positionals, values } = parseArgs({ allowPositionals: true, options: OPTIONS });

const list = (text: string | undefined) =>
  (text ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

function required(name: 'endpoint' | 'model' | 'models' | 'out-dir'): string {
  const value = values[name];
  if (!value) throw new LinieError(`--${name} is missing`);
  return value;
}

function count(
  name: 'trial' | 'trials' | 'parallel' | 'seed',
  otherwise: number,
  least = 0,
): number {
  const text = values[name];
  if (text === undefined) return otherwise;
  const value = Number(text);
  if (Number.isSafeInteger(value) && value >= least) return value;
  throw new LinieError(`--${name} needs a whole number, ${least} or more`);
}

interface Filters {
  tasks: readonly string[];
  cases: readonly string[];
  tags: readonly string[];
}

const filters = (): Filters => ({
  tasks: list(values.tasks),
  cases: list(values.cases),
  tags: list(values.tags),
});

/** The cases that were asked for. A name that fits nothing is a mistake, not an empty run. */
function choose(
  { cases }: FixtureSet,
  { tasks, cases: ids, tags }: Filters = filters(),
): readonly Case[] {
  const unknown = [
    ...tasks.filter((task) => !TASK_IDS.some((id) => id === task)),
    ...ids.filter((id) => !cases.some((item) => item.id === id)),
  ];
  if (unknown.length > 0) throw new LinieError(`Not in this set: ${unknown.join(', ')}`);
  const chosen = cases.filter(
    (item) =>
      (tasks.length === 0 || tasks.includes(item.task)) &&
      (ids.length === 0 || ids.includes(item.id)) &&
      tags.every((tag) => item.tags.some((own) => own === tag)),
  );
  if (chosen.length === 0) throw new LinieError('No case fits');
  return chosen;
}

/** A pass of experiments, as a file that can be kept with the code and run again. */
const PlanSchema = z.strictObject({
  /** The folder in `runs`. */
  label: z.string().regex(/^[\w.-]+$/),
  about: z.string().optional(),
  runs: z
    .array(
      z.strictObject({
        name: z.string().regex(/^[\w.-]+$/),
        set: z.string().min(1),
        models: z.array(z.string().min(1)).min(1),
        arms: z.array(z.string().min(1)).min(1),
        tasks: z.array(z.enum(TASK_IDS)).default([]),
        cases: z.array(z.string()).default([]),
        tags: z.array(z.string()).default([]),
        trials: z.int().min(1).max(10).default(1),
        parallel: z.int().min(1).max(8).default(1),
        /** A model behind an address on this computer, instead of Linie's own. One model only. */
        endpoint: z.string().optional(),
      }),
    )
    .min(1),
});

interface LocalRun extends Filters {
  set: string;
  models: readonly string[];
  arms: readonly string[];
  trials: number;
  parallel: number;
  endpoint?: string | undefined;
  folder: string;
  answers: string;
}

async function runLocalWith(run: LocalRun): Promise<string> {
  const fixtures = loadFixtures(run.set);
  const { models, trials, parallel } = run;
  const cases = choose(fixtures, run);
  const arms = (run.arms.length > 0 ? run.arms : [PRODUCT]).map(findArm);
  const [model = ''] = models;
  if (run.endpoint && models.length > 1) throw new LinieError('An endpoint has one model');
  const endpoint = run.endpoint ? { url: run.endpoint, model, token } : null;
  // Otherwise the models come from Linie's own data folder. The projects never do.
  const own = endpoint ? null : new Engine();
  const note = (line: string) => console.error(line);
  try {
    return await runLocal({
      ai: endpoint ? createEndpointPort(endpoint) : (own as Engine).ai,
      // Through the engine, which records a download in the network log.
      prepare: async (id) => own?.prepareModel(id, { onProgress: ({ message }) => note(message) }),
      contextWindow: endpoint && (await contextWindow(endpoint)),
      ...{ models, arms, cases, fixtures, trials, parallel, note },
      reference: findReference(),
      folder: run.folder,
      answers: run.answers,
    });
  } finally {
    await own?.close();
  }
}

const folderFor = (...names: string[]) =>
  join(RUNS, ...names.map((name) => name.replaceAll(/[^\w.-]+/g, '_')));

/** Shared by every run of a model, so that a host is read once. */
const answersFolder = () => (values.answers ? resolve(values.answers) : join(RUNS, 'answers'));

/** A harness names a set through the environment, because `describe` and `run` must agree on it. */
const harnessSet = () => values.set ?? (process.env.LINIEBENCH_FIXTURES_DIR?.trim() || 'test');

const COMMANDS: Record<string, () => Promise<void> | void> = {
  check() {
    const { id, sha256, cases } = loadFixtures(values.set ?? 'dev');
    for (const task of TASK_IDS) {
      const own = cases.filter((item) => item.task === task);
      console.log(`${task.padEnd(14)}${own.length}`);
    }
    console.log(`${id} is fine (${sha256.slice(0, 12)})`);
  },

  describe() {
    console.log(JSON.stringify(describePack(loadFixtures(harnessSet())), null, 2));
  },

  async run() {
    const endpoint = { url: required('endpoint'), model: required('model'), token };
    const trial = count('trial', 0);
    await runPack(choose(loadFixtures(harnessSet())), {
      ai: createEndpointPort(endpoint),
      model: endpoint.model,
      contextWindow: await contextWindow(endpoint),
      arm: findArm(values.arm ?? PRODUCT),
      reference: findReference(),
      trial,
      seed: count('seed', 1000 + trial),
      answers: values.answers ? resolve(values.answers) : null,
      outDir: resolve(required('out-dir')),
      print: (line) => console.log(line),
    });
  },

  async local() {
    const report = await runLocalWith({
      ...filters(),
      set: values.set ?? 'dev',
      models: list(required('models')),
      arms: list(values.arms),
      trials: count('trials', 1, 1),
      parallel: count('parallel', 1, 1),
      endpoint: values.endpoint,
      folder: folderFor(values.label ?? 'latest'),
      answers: answersFolder(),
    });
    console.log(report);
  },

  async matrix() {
    const file = positionals[1];
    if (!file) throw new LinieError('Name the plan, such as plans/systems-first-pass.json');
    let plan: z.infer<typeof PlanSchema>;
    try {
      plan = PlanSchema.parse(JSON.parse(readFileSync(resolve(file), 'utf8')));
    } catch (error) {
      throw new LinieError(`${file} is not a plan. ${(error as Error).message}`);
    }
    // Every part must be right before the first one takes hours.
    for (const run of plan.runs) {
      for (const arm of run.arms) findArm(arm);
      choose(loadFixtures(run.set), run);
    }
    for (const [index, run] of plan.runs.entries()) {
      console.error(`${index + 1}/${plan.runs.length}: ${run.name}`);
      const folder = folderFor(plan.label, run.name);
      await runLocalWith({ ...run, folder, answers: answersFolder() });
      console.log(`${run.name}: ${join(folder, 'summary.md')}`);
    }
  },
};

const command = COMMANDS[positionals[0] ?? ''];
if (!command || values.help) {
  console.log(USAGE);
  process.exitCode = values.help ? 0 : 2;
} else {
  try {
    await command();
  } catch (error) {
    if (!(error instanceof LinieError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}
