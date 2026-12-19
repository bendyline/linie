import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AiModel } from '@bendyline/linie';
import type { AiPort, TurnRequest } from '@bendyline/linie-engine/ai';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import manifest from '../package.json' with { type: 'json' };
import { type CliOptions, createProgram } from './index.ts';

let scratch: string;
let project: string;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-cli-')));
  project = join(scratch, 'project');
  mkdirSync(project);
  writeFileSync(join(project, 'a.js'), 'one');
});

afterEach(() => rmSync(scratch, { recursive: true, force: true }));

async function linie(...args: string[]): Promise<string> {
  return linieWith({}, ...args);
}

async function linieWith(
  options: { ai?: AiPort; readLine?: NonNullable<CliOptions['readLine']> },
  ...args: string[]
): Promise<string> {
  let output = '';
  const program = createProgram({
    home: join(scratch, 'home'),
    ...options,
    write: (text) => {
      output += text;
    },
  });
  await program.parseAsync(args, { from: 'user' });
  return output;
}

describe('linie', () => {
  it('tracks a folder and shows what changed', async () => {
    expect(await linie('corpus', 'list')).toContain('Nothing yet');
    expect(await linie('corpus', 'add', project)).toBe(`Added project: ${project}\n`);
    expect(await linie('snapshot', 'project')).toContain('Snapshot 1: 1 file, 3 B');
    expect(await linie('corpus', 'list')).toContain('1 file, checked');

    writeFileSync(join(project, 'a.js'), 'two!');
    writeFileSync(join(project, 'b.js'), 'new');
    expect(await linie('snapshot', 'project')).toContain('1 added, 1 modified');
    expect(await linie('snapshot', 'project')).toContain('Nothing changed since snapshot 2');
    expect(await linie('diff', 'project')).toBe(
      'Snapshot 1 -> 2: 1 added, 1 modified\nmodified  a.js\nadded     b.js\n',
    );

    expect(await linie('corpus', 'remove', 'project')).toContain('Removed project');
    expect(await linie('corpus', 'list', '--json')).toBe('[]\n');
  });

  it('scans a folder and reports what it found', async () => {
    writeFileSync(join(project, 'a.js'), 'eval(input)');
    mkdirSync(join(project, 'test'));
    writeFileSync(join(project, 'test', 'a.js'), 'eval(input)');

    const scan = await linie('scan', project);
    expect(scan).toContain('Checked 2 of 2 files');
    expect(scan).toContain('1 finding: 1 medium');
    expect(scan).toContain('1 more finding in tests');

    const list = await linie('findings', 'project');
    expect(list).toContain('MEDIUM  Runs text as code\n  a.js:1\n  eval(input)\n');
    expect(await linie('findings', 'project', '--min-severity', 'high')).toContain('No findings');

    const [finding] = JSON.parse(await linie('findings', 'project', '--json'));
    await linie('dismiss', 'project', finding.fingerprint, '--note', 'a constant');
    expect(await linie('findings', 'project')).toContain('No findings');
    expect(await linie('findings', 'project', '--dismissed')).toContain('accepted: a constant');
    await linie('dismiss', 'project', finding.fingerprint, '--undo');
    expect(await linie('findings', 'project')).toContain('1 finding');
  });

  it('shows a finding once when many files have the same text', async () => {
    for (const name of ['a.js', 'b.js', 'c.js']) writeFileSync(join(project, name), 'eval(input)');
    writeFileSync(join(project, 'd.js'), 'eval(other)');
    await linie('scan', project);
    const list = await linie('findings', 'project');
    expect(list.match(/Runs text as code/g)).toHaveLength(2);
    expect(list).toMatch(
      /id \w+\n {2}The same in 2 other places:\n {4}b\.js:1 {2}id \w+\n {4}c\.js:1/,
    );
    expect(list).toContain('4 findings: 4 medium');
  });

  it('writes reports to the terminal and to files', async () => {
    await linie('scan', project);
    expect(await linie('report', 'project')).toContain('# Security scan of `project`');
    await expect(linie('report', 'project', '--format', 'pdf')).rejects.toThrow('--output');
    const output = join(scratch, 'report.html');
    await linie('report', 'project', '--format', 'html', '--output', output);
    expect(readFileSync(output, 'utf8')).toContain('<h1');
  });

  it('prints JSON that a program can use', async () => {
    await linie('corpus', 'add', project, '--name', 'mine', '--ignore', 'dist', 'out');
    const [corpus] = JSON.parse(await linie('corpus', 'list', '--json'));
    expect(corpus).toMatchObject({
      name: 'mine',
      settings: { ignore: ['dist', 'out'] },
      latestSnapshot: null,
    });
    const { snapshot, changed } = JSON.parse(await linie('snapshot', 'mine', '--json'));
    expect(changed).toBe(true);
    expect(snapshot.files).toBe(1);
  });

  it('can leave nothing out', async () => {
    await linie('corpus', 'add', project, '--no-ignore');
    const [corpus] = JSON.parse(await linie('corpus', 'list', '--json'));
    expect(corpus.settings.ignore).toEqual([]);
  });

  it('explains how to prove that a site is yours, without asking the site', async () => {
    const text = await linie('site', 'example.com', '--prove');
    const code = /linie-[0-9a-f]{40}/.exec(text)?.[0];
    expect(text).toContain(`a file named ${code}.txt in the root folder of the site`);
    expect(text).toContain(`https://example.com/${code}.txt`);
    expect(await linie('site', 'example.com', '--prove')).toBe(text);
    expect(await linie('site', 'example.org', '--prove')).not.toBe(text);
    expect(await linie('network')).toContain('Linie has made no network requests');
    expect(await linie('corpus', 'list')).toContain('Nothing yet');
  });

  it('says what a scan took to ask, which is nothing without a model', async () => {
    const { usage } = JSON.parse(await linie('scan', project, '--json'));
    expect(usage).toEqual({ questions: 0, turns: 0, promptTokens: 0, answerTokens: 0, seconds: 0 });
  });

  it.each([
    ['is not JSON', 'second look: off', 'Cannot read'],
    ['names an unknown setting', '{"review": {"secondLok": "off"}}', 'is not a strategy. review'],
    ['has a wrong value', '{"review": {"secondLook": "maybe"}}', 'review.secondLook'],
  ])('refuses a strategy file that %s', async (_what, text, problem) => {
    const file = join(scratch, 'strategy.json');
    writeFileSync(file, text);
    const mistake = linie('scan', project, '--profile', 'standard', '--strategy', file);
    await expect(mistake).rejects.toThrow(problem);
  });

  it('reads a strategy before it asks for a model', async () => {
    const file = join(scratch, 'strategy.json');
    writeFileSync(file, '{"review": {"secondLook": "off"}}');
    const scan = linie('scan', project, '--profile', 'standard', '--strategy', file);
    await expect(scan).rejects.toThrow('Choose a model first');
  });

  it('refuses a snapshot number that is not a number', async () => {
    await linie('corpus', 'add', project);
    await expect(linie('diff', 'project', 'latest')).rejects.toThrow('not a snapshot number');
  });
});

describe('linie init', () => {
  const HERE: AiModel = {
    id: 'test:here',
    name: 'Here',
    installed: true,
    downloadBytes: null,
    fit: null,
    recommended: false,
    toolTurns: true,
  };
  const BEST: AiModel = {
    id: 'test:best',
    name: 'Best',
    installed: false,
    downloadBytes: 2_500_000_000,
    fit: 'fits',
    recommended: true,
    toolTurns: true,
  };
  let models: AiModel[];
  let prepared: string[];
  let asked: string[];

  /** Like Gezel, it recommends only a model that is still to download. */
  const ai: AiPort = {
    parallel: 1,
    listModels: async () => models,
    prepareModel: async (id) => {
      prepared.push(id);
      models = models.map((model) =>
        model.id === id ? { ...model, installed: true, recommended: false } : model,
      );
    },
    complete: async ({ model }) => {
      asked.push(model);
      return { text: '{"ready": true}', truncated: false };
    },
    close: async () => {},
  };
  const init = (...args: string[]) => linieWith({ ai }, 'init', ...args);

  beforeEach(() => {
    models = [HERE, BEST];
    prepared = [];
    asked = [];
  });

  it('downloads the model Gezel recommends, tests it and chooses it', async () => {
    const text = await init();
    expect(text).toMatch(
      /^Downloaded Best, 2\.5 GB\nIt answered a test question in \d+\.\d s\nLinie will review files with Best\n/,
    );
    expect(prepared).toEqual(['test:best']);
    expect(asked).toEqual(['test:best']);
  });

  it('keeps the chosen model when run again', async () => {
    await init();
    const again = JSON.parse(await init('--json'));
    expect(again).toMatchObject({ model: 'test:best', downloaded: false });
    expect(prepared).toEqual(['test:best', 'test:best']);
  });

  it('takes a model by its id, and can leave out the test question', async () => {
    expect(JSON.parse(await init('--model', 'test:here', '--no-check', '--json'))).toEqual({
      model: 'test:here',
      name: 'Here',
      downloaded: false,
      checkSeconds: null,
    });
    expect(asked).toEqual([]);
  });

  it('says when Gezel recommends nothing for this computer', async () => {
    models = [HERE];
    await expect(init()).rejects.toThrow('Gezel recommends no model for this computer');
  });

  it('is what a scan without a model points to', async () => {
    const scan = linieWith({ ai }, 'scan', project, '--profile', 'standard');
    await expect(scan).rejects.toThrow('Get one ready with: linie init');
  });

  it('shares its work with models use, which also gets a missing engine', async () => {
    expect(await linieWith({ ai }, 'models', 'use', 'test:here')).toBe(
      'Linie will review files with Here\n',
    );
    expect(prepared).toEqual(['test:here']);
    expect(asked).toEqual([]);
  });
});

describe('linie investigate', () => {
  const MODEL: AiModel = {
    id: 'test:chat',
    name: 'Chat',
    installed: true,
    downloadBytes: null,
    fit: null,
    recommended: true,
    toolTurns: true,
  };
  let turns: TurnRequest[];
  /** What the model does in each turn, in order. */
  let scripts: ((request: TurnRequest) => Promise<string>)[];
  const call = async (request: TurnRequest, name: string, input: unknown) => {
    const tool = request.tools.find((candidate) => candidate.name === name);
    return tool?.run(input, { budgetChars: 20_000, callId: `${name}-${turns.length}` });
  };
  const ai: AiPort = {
    parallel: 1,
    listModels: async () => [MODEL],
    prepareModel: async () => {},
    complete: async () => ({ text: '{}', truncated: false }),
    close: async () => {},
    runTurn: async (request) => {
      turns.push(request);
      const text = (await scripts.shift()?.(request)) ?? '';
      request.onEvent?.({ type: 'delta', text });
      const transcript = [
        { role: 'user' as const, content: request.task },
        { role: 'assistant' as const, content: text },
      ];
      return { text, finish: 'stop', transcript };
    },
  };
  const investigate = (...args: string[]) =>
    linieWith({ ai }, 'investigate', 'project', '--model', MODEL.id, ...args);

  beforeEach(async () => {
    turns = [];
    scripts = [];
    writeFileSync(join(project, 'a.js'), "app.get('/export', handler);\n");
    writeFileSync(join(scratch, 'access.log'), 'GET /export 200\n');
    await linie('scan', project);
  });

  it('answers a question about the project and a log, and shows each tool call', async () => {
    scripts = [
      async (request) => {
        await call(request, 'grep', { pattern: 'export', in: 'attached' });
        return 'The log shows an export.\nNothing else.';
      },
    ];
    const text = await investigate('What happened?', '--attach', join(scratch, 'access.log'));
    expect(text).toMatch(
      /^Attached access\.log \(1 line\)\n {2}· Searched in the attached files for export\nThe log shows an export\.\nNothing else\.\nGo on with: linie investigate "project" --continue [\w-]+\n$/,
    );
    expect(turns[0]?.context).toContain('access.log');
  });

  it('goes on with a conversation, asks line by line, and saves the report', async () => {
    scripts = [
      async (request) => {
        await call(request, 'write_report', { section: 'summary', text: 'Lock the route.' });
        return 'Written.';
      },
    ];
    const first = JSON.parse(await investigate('Write a report', '--json'));
    expect(first.turns[0]).toMatchObject({ answer: 'Written.', sections: ['summary'] });

    const lines = ['Anything else?', ''];
    scripts = [async () => 'No.'];
    const text = await linieWith(
      { ai, readLine: async () => lines.shift() ?? null },
      'investigate',
      'project',
      '--model',
      MODEL.id,
      '--continue',
      first.investigation,
    );
    expect(text).toContain('Ask about project. An empty line ends the conversation.\nNo.\n');
    expect(turns[1]?.history).toEqual([
      { role: 'user', content: 'Write a report' },
      { role: 'assistant', content: 'Written.' },
    ]);

    const output = join(scratch, 'remediation.md');
    await investigate('--continue', first.investigation, '--report', output);
    expect(readFileSync(output, 'utf8')).toContain('`Lock the route.`');
    expect(await investigate('--list')).toMatch(/2 messages {2}Write a report\n$/);
  });

  it('refuses a report of an unknown kind, and a conversation about another project', async () => {
    await expect(investigate('--report', 'out.txt')).rejects.toThrow('Name the report with');
    writeFileSync(join(scratch, 'other.js'), 'x');
    await linie('corpus', 'add', scratch, '--name', 'other');
    await linie('scan', 'other');
    scripts = [async () => 'Hi.'];
    const { investigation } = JSON.parse(await investigate('Hello', '--json'));
    await expect(
      linieWith({ ai }, 'investigate', 'other', '--continue', investigation, 'Hi'),
    ).rejects.toThrow('That conversation is not about other');
  });
});

describe('the linie executable', () => {
  const run = (...args: string[]) =>
    spawnSync(
      process.execPath,
      ['--conditions=@bendyline/source', join(import.meta.dirname, 'bin.ts'), ...args],
      { encoding: 'utf8', env: { ...process.env, LINIE_HOME: join(scratch, 'home') } },
    );

  it('prints its version', () => {
    expect(run('--version')).toMatchObject({ status: 0, stdout: `${manifest.version}\n` });
  });

  it('exits with 2 and one line for a problem the user can fix', () => {
    expect(run('snapshot', 'evil\u001b[2J')).toMatchObject({
      status: 2,
      stdout: '',
      stderr: 'There is no corpus named "evil\\u{1b}[2J"\n',
    });
  });

  it('exits with 1 only when a finding is serious enough', () => {
    writeFileSync(join(project, 'a.js'), 'eval(input)');
    expect(run('scan', project, '--fail-on', 'high').status).toBe(0);
    expect(run('scan', project, '--fail-on', 'medium').status).toBe(1);
  });

  it('exits with 2 for an unknown command', () => {
    expect(run('frobnicate').status).toBe(2);
  });
});
