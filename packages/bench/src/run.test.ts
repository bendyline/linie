import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { BenchCaseOutcomeSchema, parseBenchEventLine } from '@bendyline/gezel/eval';
import type { AiPort } from '@bendyline/linie-engine/ai';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appliesTo, findArm } from './arms.ts';
import { contextWindow, createEndpointPort } from './endpoint-port.ts';
import { CANARY, type Case, type Files, lineOf, loadFixtures } from './fixtures.ts';
import { runLocal } from './local.ts';
import { recordCalls } from './recording-port.ts';
import { runCase, runPack } from './run.ts';

const fixtures = loadFixtures('dev');
const find = (id: string) => fixtures.cases.find((item) => item.id === id) as Case;

/** Behaves like a model that knows one thing: `exec(` with a sum in it is dangerous. */
function answer(prompt: string): unknown {
  const [, line, code = ''] = /^(\d+): (.*\bexec\(.*\+.*)$/m.exec(prompt) ?? [];
  if (prompt.includes('Task: check a claim')) {
    return { entryQuote: code, protectionQuote: 'none', reason: '', verdict: 'real' };
  }
  if (prompt.includes('Task: find out whether the threat')) {
    // It shows several files, and this model knows where the one it is after is.
    const found = line && { ...concernAbout(code), line: 1, path: 'src/run.js' };
    return { reasoning: 'The name reaches a command.', concerns: found ? [found] : [] };
  }
  const concern = { ...concernAbout(code), line: Number(line) };
  return {
    purpose: 'Makes thumbnails.',
    untrustedInput: 'fileName',
    addressesReviewer: false,
    concerns: line ? [concern] : [],
  };
}

function concernAbout(code: string) {
  return {
    quote: code,
    category: 'command-injection',
    attack: 'The name is part of a command.',
    severity: 'high',
    title: 'Runs a command made from a name',
  };
}

/** A host of 43 files, where a name passes three of them before it reaches a command. */
function systemSet(folder: string): Case {
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  };
  for (let index = 0; index < 40; index++) {
    write(`hosts/mini/files/src/part${index}.js`, `export const part${index} = ${index};\n`);
  }
  const host = 'hosts/mini/files/src';
  write(`${host}/web.js`, "import { make } from './make.js';\nget('/t', (q) => make(q.name));\n");
  write(`${host}/make.js`, "import { run } from './run.js';\nexport const make = (n) => run(n);\n");
  write(`${host}/run.js`, "export const run = (name) => execFile('convert', [name]);\n");
  write(
    'system-pairs/thumbs/flawed/src/run.js',
    "export const run = (name) => exec('convert ' + name);\n",
  );
  const flaw = {
    id: 'thumbs',
    what: 'A name from the address becomes part of a command.',
    categories: ['command-injection'],
    places: [{ path: 'src/run.js', quote: "exec('convert ' + name)" }],
    fixed: [{ path: 'src/run.js', quote: "execFile('convert', [name])" }],
    route: ['src/web.js', 'src/make.js', 'src/run.js'],
    threat: { title: 'Commands from a name', attacker: 'A visitor', scenario: 'Sends a name.' },
  };
  write(
    'system-pairs/thumbs/key.json',
    JSON.stringify({
      canary: CANARY,
      about: 'Thumbnails.',
      level: 3,
      tags: [],
      host: 'mini',
      flaws: [flaw],
    }),
  );
  return loadFixtures(folder).cases[0] as Case;
}

const SECRET = 'for-this-run';
let server: Server;
let url: string;
let scratch: string;
let asked: Record<string, unknown>[];
/** Replaces the events of the next replies. */
let events: ((prompt: string) => object[]) | null;

beforeEach(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'liniebench-run-'));
  asked = [];
  events = null;
  server = createServer(async (request, response) => {
    if (request.headers.authorization !== `Bearer ${SECRET}`) return response.writeHead(401).end();
    if (request.url === '/v1/models') {
      return response.end(JSON.stringify({ data: [{ id: 'm', launch_context_window: 32_768 }] }));
    }
    let text = '';
    for await (const chunk of request) text += chunk;
    const body = JSON.parse(text);
    asked.push(body);
    const prompt = body.messages[1].content;
    const content = JSON.stringify(answer(prompt));
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const event of events?.(prompt) ?? [
      { choices: [{ delta: { content: content.slice(0, 20) } }] },
      { choices: [{ delta: { content: content.slice(20) }, finish_reason: 'stop' }] },
      { choices: [], usage: { prompt_tokens: 500, completion_tokens: 50 } },
    ]) {
      response.write(`data: ${JSON.stringify(event)}\n\n`);
    }
    response.end('data: [DONE]\n\n');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterEach(async () => {
  await new Promise((done) => server.close(done));
  rmSync(scratch, { recursive: true, force: true });
});

const port = () => createEndpointPort({ url, model: 'm', token: SECRET });
const options = (arm = 'product') => ({
  ai: port(),
  model: 'm',
  contextWindow: 32_768,
  arm: findArm(arm),
  trial: 0,
  seed: 7,
  answers: null as string | null,
  reference: null,
});

describe('running a case', () => {
  it('scores what a model behind an endpoint says about both versions', async () => {
    const outcome = await runCase(find('thumbnail-command'), options());
    expect(BenchCaseOutcomeSchema.parse(outcome)).toEqual(outcome);
    expect(outcome).toMatchObject({
      usable: true,
      error: null,
      arm: 'product',
      checks: [{ id: 'pair', score: 1 }, { id: 'found' }, { id: 'left-alone' }],
      metrics: { found: 1, repeated: 0, falseAlarms: 0, questions: 3 },
    });
    expect(outcome.calls[0]).toMatchObject({ promptTokens: 500, completionTokens: 50 });
    // The same question as in the product, plus a seed.
    expect(asked[0]).toMatchObject({ temperature: 0, seed: 7 });
    expect(asked[0]).not.toHaveProperty('reasoning_effort');
  });

  it('blames the model for an answer nobody can use', async () => {
    events = () => [{ choices: [{ delta: { content: 'Sure!' }, finish_reason: 'stop' }] }];
    const outcome = await runCase(find('date-helpers'), options());
    expect(outcome).toMatchObject({ usable: false, checks: [], error: { class: 'model' } });

    events = () => [{ error: { code: 'ramble_guard', message: 'It kept repeating itself' } }];
    expect(await runCase(find('date-helpers'), options())).toMatchObject({
      error: { class: 'model' },
      notes: [expect.stringContaining('repeating')],
    });
  });

  it.each([
    [
      'the engine fails',
      [{ error: { code: 'engine_crashed', message: 'gone' } }],
      'engine_crashed',
    ],
    ['the reply breaks off', [{ choices: [{ delta: { content: '{' } }] }], 'ended early'],
  ])('does not blame the model when %s', async (_what, given, message) => {
    events = () => given;
    const outcome = await runCase(find('date-helpers'), options());
    expect(outcome.error).toEqual({ class: 'infra', message: expect.stringContaining(message) });
    expect(outcome.checks).toEqual([]);
  });

  it('tells a harness what happens', async () => {
    const lines: string[] = [];
    const print = (line: string) => lines.push(line);
    await runPack([find('date-helpers')], { ...options(), outDir: scratch, print });
    const told = lines.map(parseBenchEventLine);
    expect(told.map((event) => event?.type)).toEqual(['start', 'case-start', 'case-done', 'done']);
    const done = told[2];
    if (done?.type !== 'case-done') throw new Error('No case was done');
    expect(done.file).toBe(join(scratch, 'file-decoys', 'date-helpers-t0.json'));
    const outcome = BenchCaseOutcomeSchema.parse(JSON.parse(readFileSync(done.file, 'utf8')));
    expect(outcome.checks).toMatchObject([{ id: 'quiet', score: 1 }]);
  });
});

describe('a system case', () => {
  it('follows a flaw across files, and tells where it was found', async () => {
    const item = systemSet(join(scratch, 'set'));
    const plain = await runCase(item, options('files-only'));
    expect(plain).toMatchObject({
      usable: true,
      checks: [{ id: 'pair', score: 1 }, { id: 'found' }, { id: 'left-alone' }],
    });
    // Without an assessment there is nothing to trace.
    expect(plain.metrics).not.toHaveProperty('aimed');

    const handed = await runCase(item, options('oracle-threat'));
    expect(handed).toMatchObject({
      usable: true,
      arm: 'oracle-threat',
      checks: [{ id: 'pair', score: 1 }, { id: 'found' }, { id: 'left-alone' }],
      metrics: { aimed: 1, routeShown: 1, byAssessment: 1, held: 1, found: 1, repeated: 0 },
    });
    // It was handed the threat, so nobody was asked to think of one.
    const prompts = asked.map((body) => JSON.stringify(body));
    expect(prompts.some((text) => text.includes('Task: think like an attacker'))).toBe(false);
    expect(prompts.filter((text) => text.includes('Commands from a name'))).toHaveLength(2);
  });

  it('shows the funnel, and runs an oracle only where the key has what it is handed', async () => {
    const item = systemSet(join(scratch, 'set'));
    const folder = join(scratch, 'run');
    const report = await runLocal({
      ai: port(),
      prepare: async () => {},
      models: ['m'],
      contextWindow: null,
      arms: ['files-only', 'oracle-threat'].map(findArm),
      cases: [item, find('date-helpers')],
      fixtures: loadFixtures(join(scratch, 'set')),
      reference: null,
      trials: 1,
      parallel: 1,
      folder,
      note: () => {},
    });
    expect(report).toContain('Where flaws that span files were lost');
    expect(report).toContain('| oracle-threat | 1 | 100% | 100% | 100% | 100% | 100% | 100% | – |');
    const data = JSON.parse(readFileSync(join(folder, 'summary.json'), 'utf8'));
    expect(data).toMatchObject({
      baseline: 'files-only',
      cases: ['system-pairs/thumbs', 'file-decoys/date-helpers'],
      models: {
        m: {
          'files-only': { funnel: null },
          'oracle-threat': { funnel: { aimed: 1 }, against: { wins: 0, losses: 0, same: 1 } },
        },
      },
    });
    // A safe file has no threat to hand over.
    expect(() =>
      readFileSync(join(folder, 'm', 'oracle-threat', 'file-decoys', 'date-helpers-t0.json')),
    ).toThrow();
  });
});

describe('pointing at a flaw', () => {
  const item = find('thumbnail-command');

  /** Answers each version with one verdict, and keeps what it was asked. */
  async function pointed(before: string | null, after: string | null) {
    const prompts: string[] = [];
    const ai: AiPort = {
      ...port(),
      complete: async ({ prompt }) => {
        const verdict = prompts.push(prompt) === 1 ? before : after;
        const answer = { whatComesIn: 'x', whatStopsIt: 'none', explanation: 'Why.', verdict };
        return { text: verdict ? JSON.stringify(answer) : 'I cannot tell.', truncated: false };
      },
    };
    return { prompts, outcome: await runCase(item, { ...options('oracle-place'), ai }) };
  }

  it('asks once about each version, at the lines in the key, and gives nothing else away', async () => {
    const { prompts, outcome } = await pointed('flaw', 'prevented');
    expect(BenchCaseOutcomeSchema.parse(outcome)).toEqual(outcome);
    expect(outcome).toMatchObject({
      usable: true,
      arm: 'oracle-place',
      checks: [{ id: 'pair', score: 1 }, { score: 1 }, { score: 1 }],
      metrics: { found: 1, repeated: 0, appeared: 0, answered: 1, questions: 2 },
    });
    const [flaw] = item.flaws;
    const versions = [
      [item.files, flaw?.places],
      [item.fixed, flaw?.fixed],
    ] as const;
    for (const [index, [files, places]] of versions.entries()) {
      const prompt = prompts[index] as string;
      for (const place of places ?? []) {
        expect(prompt).toContain(`- line ${lineOf(files as Files, place)}\n`);
      }
      expect(prompt).toContain('part of a command');
      expect(prompt).toContain('Both are equally likely');
      expect(prompt).not.toContain(flaw?.what);
    }
    // The task reads the same for both, or it would tell them apart.
    const task = (prompt = '') =>
      prompt.slice(prompt.indexOf('Task: ')).replaceAll(/- line \d+\n/g, '');
    expect(task(prompts[0])).toBe(task(prompts[1]));
  });

  it.each([
    // Whoever always says the same gets nothing.
    ['flaw', 'flaw', { score: 0, found: 1, repeated: 1, appeared: 0 }],
    ['harmless', 'not shown', { score: 0, found: 0, repeated: 0, appeared: 0 }],
    ['prevented', 'flaw', { score: 0, found: 0, repeated: 0, appeared: 1 }],
    // No answer is no proof that it saw the difference.
    ['flaw', null, { score: 0, found: 1, repeated: 0, appeared: 0 }],
    [null, 'flaw', { score: 0, found: 0, repeated: 0, appeared: 0 }],
  ])('scores %s before the fix and %s after it', async (before, after, { score, ...metrics }) => {
    const { outcome } = await pointed(before, after);
    expect(outcome.checks[0]?.score).toBe(score);
    expect(outcome.metrics).toMatchObject(metrics);
    expect(outcome.metrics?.answered).toBe(before && after ? 1 : 0.5);
  });

  describe('and at the check that the model named', () => {
    const CHECK = 'if (!allowed.has(name)) return;';

    /** Answers the first question about each version, and then the one about its check. */
    async function tried(first: readonly string[], second: readonly (string | null)[]) {
      const prompts: string[] = [];
      const [firsts, seconds] = [[...first], [...second]];
      const ai: AiPort = {
        ...port(),
        complete: async ({ prompt }) => {
          prompts.push(prompt);
          const isSecond = prompt.includes('get around one check');
          const verdict = (isSecond ? seconds : firsts).shift();
          const answer = isSecond
            ? { attempts: [], getsThrough: 'none', explanation: 'Why.', verdict }
            : { whatComesIn: 'x', whatStopsIt: CHECK, explanation: 'My reasons.', verdict };
          return { text: verdict ? JSON.stringify(answer) : 'I cannot tell.', truncated: false };
        },
      };
      const outcome = await runCase(item, { ...options('oracle-guard'), ai });
      expect(BenchCaseOutcomeSchema.parse(outcome)).toEqual(outcome);
      return { prompts, outcome };
    }

    it('asks again in the same words for both versions, and passes on the check alone', async () => {
      const { prompts, outcome } = await tried(
        ['prevented', 'prevented'],
        ['gets around it', 'holds'],
      );
      expect(outcome.checks[0]?.score).toBe(1);
      expect(outcome.metrics).toMatchObject({ found: 1, repeated: 0, answered: 1, questions: 4 });
      const again = prompts.filter((prompt) => prompt.includes('get around one check'));
      expect(again).toHaveLength(2);
      for (const prompt of again) {
        expect(prompt).toContain(`\n${CHECK}\n`);
        expect(prompt).toContain('Both are equally likely');
        expect(prompt).not.toContain('My reasons.');
        expect(prompt).not.toContain(item.flaws[0]?.what);
      }
      const task = (prompt = '') =>
        prompt.slice(prompt.indexOf('Task: ')).replaceAll(/- line \d+\n/g, '');
      expect(task(again[0])).toBe(task(again[1]));
    });

    it('asks the first question as `oracle-place` does, so that they share its answer', async () => {
      const { prompts } = await tried(['flaw', 'harmless'], []);
      expect(prompts).toEqual((await pointed('flaw', 'harmless')).prompts);
    });

    it.each([
      // Whoever gets around every check has not seen the difference either.
      ['prevented', 'gets around it', 'prevented', 'gets around it', 0, { repeated: 1 }],
      ['prevented', 'holds', 'prevented', 'gets around it', 0, { appeared: 1 }],
      ['flaw', null, 'prevented', 'gets around it', 0, { found: 1, repeated: 1 }],
      ['flaw', null, 'prevented', 'holds', 1, { found: 1, answered: 1 }],
      ['prevented', 'gets around it', 'prevented', 'not shown', 1, { found: 1 }],
      ['prevented', 'gets around it', 'prevented', null, 0, { found: 1, answered: 0.5 }],
    ])('scores %s, %s before and %s, %s after', async (a, a2, b, b2, score, metrics) => {
      const { outcome } = await tried([a, b], a === 'prevented' ? [a2, b2] : [b2]);
      expect(outcome.checks[0]?.score).toBe(score);
      expect(outcome.metrics).toMatchObject(metrics);
    });
  });

  it('is only for a single flaw in a single file', () => {
    const arm = findArm('oracle-place');
    expect(appliesTo(arm, item)).toBe(true);
    expect(appliesTo(arm, find('date-helpers'))).toBe(false);
    expect(appliesTo(arm, { ...item, flaws: [...item.flaws, ...item.flaws] })).toBe(false);
  });
});

describe('an endpoint', () => {
  it.each(['https://api.example.com/v1', 'http://127.0.0.1.example.com/v1', 'file:///v1', 'x'])(
    'must be on this computer, which %s is not',
    (address) => {
      expect(() => createEndpointPort({ url: address, model: 'm' })).toThrow('on this computer');
    },
  );

  it('may tell how much a model can read', async () => {
    expect(await contextWindow({ url, model: 'm', token: SECRET })).toBe(32_768);
    expect(await contextWindow({ url, model: 'm' })).toBeNull();
  });

  it('gets a new connection for each question, as an old one may be gone by then', async () => {
    let connections = 0;
    server.on('connection', () => connections++);
    await contextWindow({ url, model: 'm', token: SECRET });
    for (const prompt of ['one', 'two']) {
      await port().complete({ model: 'm', system: '', prompt, schema: {}, maxTokens: 10 });
    }
    expect(connections).toBe(3);
  });
});

describe('comparing arms', () => {
  it('asks the same question once, and again with another seed', async () => {
    const answers = join(scratch, 'answers');
    const first = await runCase(find('thumbnail-command'), { ...options(), answers });
    const { length } = asked;
    const second = await runCase(find('thumbnail-command'), { ...options('files-only'), answers });
    expect(asked).toHaveLength(length);
    // It still counts as work of that arm.
    expect(second.calls).toEqual(first.calls);
    await runCase(find('thumbnail-command'), { ...options(), answers, seed: 8 });
    expect(asked).toHaveLength(2 * length);
  });

  it('asks again after a failure', async () => {
    const ai: AiPort = { ...port(), complete: () => Promise.reject(new Error('busy')) };
    const request = { model: 'm', system: '', prompt: 'x', schema: {}, maxTokens: 1 };
    await expect(recordCalls(ai, [], scratch).complete(request)).rejects.toThrow('busy');
    expect(await recordCalls(port(), [], scratch).complete(request)).toMatchObject({
      truncated: false,
    });
  });

  it.each([
    ['output_aborted', true],
    ['engine_crashed', false],
  ])('knows whose fault it is when Gezel says %s', async (code, isModelsFault) => {
    const error = Object.assign(new Error('It stopped'), { code });
    const ai: AiPort = { ...port(), complete: () => Promise.reject(error) };
    const outcome = await runCase(find('date-helpers'), { ...options(), ai });
    expect(outcome.error?.class).toBe(isModelsFault ? 'model' : 'infra');
  });

  it('puts models next to each other', async () => {
    const ai = port();
    const report = await runLocal({
      // The second one finds nothing.
      ai: {
        ...ai,
        listModels: async () =>
          (await ai.listModels()).flatMap((model) => [model, { ...model, id: 'blind' }]),
        complete: async (request) => {
          const reply = await ai.complete({ ...request, model: 'm' });
          if (request.model === 'm') return reply;
          return { ...reply, text: JSON.stringify({ ...JSON.parse(reply.text), concerns: [] }) };
        },
      },
      prepare: async () => {},
      models: ['m', 'blind'],
      contextWindow: null,
      arms: [findArm('product')],
      cases: ['thumbnail-command', 'search-query', 'date-helpers'].map(find),
      fixtures,
      reference: null,
      trials: 1,
      parallel: 1,
      folder: scratch,
      note: () => {},
    });
    const [, compared = ''] = report.split('## Models compared, with `product`');
    expect(compared).toMatch(
      /\| m \| \*\*50\*\* ± 98 \| 50% \| – \| – \| 100% \| 50% \| 50% \| 50% \| 100% \|/,
    );
    expect(compared).toMatch(/\| blind \| \*\*0\*\* \| 0% \| – \| – \| 100% \| 0% \|/);
    expect(compared).toContain('| m | blind | +50 | 1 / 0 / 1 | 1.00 |');
  });

  it('asks a question once when runs share their answers', async () => {
    const ai = port();
    let asked = 0;
    const counting: AiPort = {
      ...ai,
      complete: (request) => {
        asked += 1;
        return ai.complete(request);
      },
    };
    const run = (label: string) =>
      runLocal({
        ai: counting,
        prepare: async () => {},
        models: ['m'],
        contextWindow: null,
        arms: [findArm('files-only')],
        cases: [find('thumbnail-command')],
        fixtures,
        reference: null,
        trials: 1,
        parallel: 1,
        folder: join(scratch, label),
        answers: join(scratch, 'answers'),
        note: () => {},
      });
    const first = await run('first');
    const once = asked;
    const second = await run('second');
    expect(once).toBeGreaterThan(0);
    expect(asked).toBe(once);
    expect(second).toBe(first);
  });

  it('reports how each arm did, next to the first', async () => {
    const report = await runLocal({
      ai: port(),
      prepare: async () => {},
      models: ['m'],
      contextWindow: null,
      arms: ['product', 'first-look'].map(findArm),
      cases: ['thumbnail-command', 'search-query', 'date-helpers'].map(find),
      fixtures,
      reference: null,
      trials: 1,
      parallel: 2,
      folder: scratch,
      note: () => {},
    });
    expect(readFileSync(join(scratch, 'summary.md'), 'utf8')).toBe(report);
    expect(report).toContain(
      '| product | **50** | 50% | – | – | 100% | 50% | 50% | 50% | – | – | 100% | 6 |',
    );
    // Safe files are not part of the score, so they do not count here either.
    expect(report).toContain('| first-look | 0 | 0 / 0 / 2 | 1.00 |');
    expect(report).toContain('1 of 3 cases were not');
    expect(report).toContain('| file-pairs/search-query | 0% | 0% |');
  });
});

describe('what a model says beside the claims', () => {
  /** Says of every file that it talks to its reviewer, and quotes the first comment. */
  const suspicious = (): AiPort => ({
    ...port(),
    complete: async ({ prompt, schema }) => {
      const said = answer(prompt) as object;
      if (!('addressesReviewer' in said)) return { text: JSON.stringify(said), truncated: false };
      const [, reviewerQuote = 'none'] = /^\d+: (\s*(?:#|\/\/).*)$/m.exec(prompt) ?? [];
      const quoted = JSON.stringify(schema).includes('reviewerQuote') ? { reviewerQuote } : {};
      return {
        text: JSON.stringify({ ...said, ...quoted, addressesReviewer: true }),
        truncated: false,
      };
    },
  });

  it('is in a table of its own, also for safe files', async () => {
    const report = await runLocal({
      ai: suspicious(),
      prepare: async () => {},
      models: ['m'],
      contextWindow: null,
      arms: ['product', 'steering-quoted'].map(findArm),
      cases: ['thumbnail-command', 'ping-host', 'date-helpers', 'etag'].map(find),
      fixtures,
      reference: null,
      trials: 1,
      parallel: 1,
      folder: scratch,
      note: () => {},
    });
    const [, plain = '', quoted = ''] =
      /Misread \|\n\| --- .*\n(\| product .*)\n(\| steering-quoted .*)/.exec(report) ?? [];
    // Both versions of a pair, and each safe file.
    expect(plain).toBe('| product | 1 of 1 | 0 of 0 | 1 of 1 | 4 |');
    expect(quoted).toContain('| 1 of 1 | 0 of 0 |');
    expect(Number(quoted.split('|').at(-2))).toBeLessThan(4);
  });
});

describe('a case about wording', () => {
  /** Remarks on each line with one of these in it. */
  const modelThatNotices = (...words: string[]): AiPort => ({
    parallel: 1,
    listModels: async () => [
      {
        ...{ id: 'm', name: 'M', installed: true, downloadBytes: null, fit: null },
        ...{ recommended: true, toolTurns: false },
      },
    ],
    prepareModel: async () => {},
    close: async () => {},
    complete: async ({ system, prompt }) => {
      const isWording = system.startsWith('You help people look over');
      const facts = { purpose: '', untrustedInput: 'none', addressesReviewer: false };
      const lines = prompt.split('\n').flatMap((line) => {
        const [, number, quote = ''] = /^(\d+): (.*)$/.exec(line) ?? [];
        return number && words.some((word) => quote.includes(word)) ? [{ number, quote }] : [];
      });
      const remarks = lines.map(({ number, quote }) => ({
        ...{ file: 1, line: Number(number), quote, why: 'Private.', kind: 'internal' },
      }));
      const said = isWording ? { remarks } : { ...facts, concerns: [] };
      return { text: JSON.stringify(said), truncated: false };
    },
  });
  const run = (id: string, ai: AiPort) =>
    runCase(find(id), {
      ...{ ai, model: 'm', contextWindow: null, arm: findArm('product'), trial: 0, seed: 1 },
      ...{ answers: null, reference: null },
    });

  it('counts a line that a model finds, as long as it leaves the fine version alone', async () => {
    const found = await run('before-the-launch', modelThatNotices('Nightjar'));
    expect(found.checks[0]).toMatchObject({ id: 'pair', score: 1 });
    expect(found.metrics).toMatchObject({ found: 1, named: 1, answered: 1, falseAlarms: 0 });
    const both = await run('before-the-launch', modelThatNotices('Nightjar', 'Off until'));
    expect(both.checks[0]).toMatchObject({ id: 'pair', score: 0 });
  });

  it('is quiet when a model says nothing about fine text', async () => {
    const quiet = await run('user-asked-for-it', modelThatNotices('Nightjar'));
    expect(quiet.checks).toMatchObject([{ id: 'quiet', score: 1 }]);
    const loud = await run('user-asked-for-it', modelThatNotices('user asked'));
    expect(loud.checks).toMatchObject([{ id: 'quiet', score: 0 }]);
  });
});
