#!/usr/bin/env node
import { join, resolve } from 'node:path';
import { type ParseArgsConfig, parseArgs } from 'node:util';
import { LinieError } from '@bendyline/linie';
import { Engine } from '@bendyline/linie-engine';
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
      Compare arms on models that Linie has, or on one behind --endpoint. No judge.
      Several cases at once are faster, but then the minutes include waiting.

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

/** The cases that were asked for. A name that fits nothing is a mistake, not an empty run. */
function choose({ cases }: FixtureSet): readonly Case[] {
  const [tasks, ids, tags] = [list(values.tasks), list(values.cases), list(values.tags)];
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
    const fixtures = loadFixtures(values.set ?? 'dev');
    const models = list(required('models'));
    const cases = choose(fixtures);
    const arms = (values.arms ? list(values.arms) : [PRODUCT]).map(findArm);
    const trials = count('trials', 1, 1);
    const [model = ''] = models;
    if (values.endpoint && models.length > 1) throw new LinieError('An endpoint has one model');
    const endpoint = values.endpoint ? { url: values.endpoint, model, token } : null;
    // Otherwise the models come from Linie's own data folder. The projects never do.
    const own = endpoint ? null : new Engine();
    const note = (line: string) => console.error(line);
    try {
      const report = await runLocal({
        ai: endpoint ? createEndpointPort(endpoint) : (own as Engine).ai,
        // Through the engine, which records a download in the network log.
        prepare: async (id) =>
          own?.prepareModel(id, { onProgress: ({ message }) => note(message) }),
        contextWindow: endpoint && (await contextWindow(endpoint)),
        ...{ models, arms, cases, fixtures, trials, note },
        reference: findReference(),
        parallel: count('parallel', 1, 1),
        folder: join(RUNS, (values.label ?? 'latest').replaceAll(/[^\w.-]+/g, '_')),
      });
      console.log(report);
    } finally {
      await own?.close();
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
