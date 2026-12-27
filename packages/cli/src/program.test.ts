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

describe('linie wording', () => {
  it('lists text by what it is about, and takes back what is OK', async () => {
    writeFileSync(join(project, 'a.js'), '// a dumb idea\n// dumb, ask greta@fjordbank.no\n');
    const scan = await linie('scan', project);
    expect(scan).toContain('Wording to look at: 1 private details, 2 language. See it with:');

    const listed = await linie('wording', 'project');
    expect(listed).toContain(
      'Private details\n  Contact details: greta@fjordbank.no\n    a.js:2  id ',
    );
    expect(listed).toContain('Language\n  Mild word: dumb  (2 places)\n');
    expect(listed).toContain('Checked the wording of 1 of 1 file\n3 places to look at\n');

    const [, id = ''] = /a\.js:1 {2}id (\w+)/.exec(listed) ?? [];
    expect(await linie('wording', 'project', '--allow', id)).toBe(
      'OK in this text: // a dumb idea\n',
    );
    expect(await linie('wording', 'project', '--allow', 'Dumb')).toBe('OK in this project: dumb\n');
    expect(await linie('wording', 'project', '--allow', 'greta@fjordbank.no', '--everywhere')).toBe(
      'OK everywhere: greta@fjordbank.no\n',
    );
    expect(await linie('wording', 'project')).toContain(
      '0 places to look at, and 3 that you said are OK (--allowed)',
    );
    expect(await linie('wording', 'project', '--allowed')).toBe(
      [
        '   3  OK everywhere: greta@fjordbank.no',
        '   2  OK in this project: dumb',
        '   1  OK in this text: dumb in // a dumb idea\n',
      ].join('\n'),
    );
    expect(await linie('wording', 'project', '--undo', '3')).toContain(
      'No longer 3  OK everywhere',
    );
    expect(await linie('wording', 'project', '--kind', 'contact', '--json')).toContain('greta');
    await expect(linie('wording', 'project', '--allow', 'nope')).rejects.toThrow('about "nope"');
  });

  it('can fail for a hook', async () => {
    await linie('scan', project);
    try {
      await linie('wording', 'project', '--fail');
      expect(process.exitCode ?? 0).toBe(0);
      writeFileSync(join(project, 'a.js'), '// dumb');
      await linie('scan', project);
      await linie('wording', 'project', '--fail');
      expect(process.exitCode).toBe(1);
    } finally {
      process.exitCode = 0;
    }
  });
});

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

  it('says what a project depends on without asking anyone', async () => {
    const packages = {
      'node_modules/a': { version: '1.0.0' },
      'node_modules/b': { version: '2.0.0' },
    };
    writeFileSync(join(project, 'package-lock.json'), JSON.stringify({ packages }));
    writeFileSync(join(project, 'uv.lock'), 'version = 1');
    const scan = await linie('scan', project);
    expect(scan).toContain('It depends on 2 packages, which are not part of this scan\n');
    expect(scan).toContain('Check them too with: linie scan "project" --dependencies');
    expect(scan).toContain('Not used: uv.lock. Linie cannot check Python packages yet');
    expect(await linie('network')).toContain('Linie has made no network requests');
    expect(await linie('report', 'project')).toContain('Its lockfiles install 2 npm packages.');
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
    expect(await linie('report', 'project', '--type', 'threats')).toContain('# Threat model');
    await expect(
      linie('report', 'project', '--type', 'tasks', '--format', 'pdf', '--output', output),
    ).rejects.toThrow('only as md, json');
  });

  it('hands out a work list, and reads back what was said in it', async () => {
    writeFileSync(join(project, 'a.js'), 'eval(atob(x));');
    await linie('scan', project);
    const list = join(scratch, 'work.md');
    await linie('report', 'project', '--type', 'tasks', '--output', list);
    expect(await linie('answers', 'project')).toBe('No answers are kept\n');

    const filledIn = readFileSync(list, 'utf8')
      .replace('answered by:', 'answered by: Agent')
      .replace('outcome: open\nnote:', 'outcome: not a problem\nnote: x never leaves the page');
    writeFileSync(list, filledIn);
    const read = await linie('answers', 'project', list);
    expect(read).toContain('NOT A PROBLEM  Decodes text and runs it as code\n  a.js:1\n');
    expect(read).toContain('Agent says: x never leaves the page\n  Linie still finds it.\n');
    expect(read).toContain('1 answer, 0 tasks without one\nNothing is kept yet.');
    expect(await linie('answers', 'project')).toBe('No answers are kept\n');

    expect(await linie('answers', 'project', list, '--keep')).toContain('No finding was dismissed');
    const [kept] = JSON.parse(await linie('answers', 'project', '--json'));
    expect(kept).toMatchObject({ outcome: 'not-a-problem', by: 'Agent', standing: 'found' });
    // It stays a finding, for the user to decide about.
    expect(await linie('findings', 'project')).toContain('Decodes text and runs it as code');
    expect(await linie('report', 'project')).toContain('What was said about findings');

    const id = kept.finding.fingerprint;
    expect(await linie('answers', 'project', '--forget', id)).toContain(`answer about ${id}`);
    await expect(linie('answers', 'project', '--forget', id)).rejects.toThrow(id);
    await expect(linie('answers', 'project', '--keep')).rejects.toThrow('Name the work list');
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
    const mistake = linie('scan', project, '--profile', 'core', '--strategy', file);
    await expect(mistake).rejects.toThrow(problem);
  });

  it('reads a strategy before it asks for a model', async () => {
    const file = join(scratch, 'strategy.json');
    writeFileSync(file, '{"review": {"secondLook": "off"}}');
    const scan = linie('scan', project, '--profile', 'core', '--strategy', file);
    await expect(scan).rejects.toThrow('Choose a model first');
  });

  it('changes only what a strategy file names in the way a model is asked', async () => {
    const prompts: string[] = [];
    const ai: AiPort = {
      parallel: 1,
      listModels: async () => [
        {
          id: 'test:qwen3.8-27b-q4',
          name: 'Qwen 3.8',
          installed: true,
          downloadBytes: null,
          fit: null,
          recommended: false,
          toolTurns: false,
        },
      ],
      prepareModel: async () => {},
      complete: async ({ prompt }) => {
        prompts.push(prompt);
        const answer = { purpose: '', untrustedInput: '', addressesReviewer: false, concerns: [] };
        return { text: JSON.stringify(answer), truncated: false };
      },
      close: async () => {},
    };
    writeFileSync(join(project, 'a.js'), 'module.exports = (name) => name;\n');
    const file = join(scratch, 'strategy.json');
    const scan = (strategy: string) => {
      writeFileSync(file, strategy);
      const flags = ['--profile', 'core', '--model', 'test:qwen3.8-27b-q4', '--strategy', file];
      return linieWith({ ai }, 'scan', project, ...flags);
    };
    await scan('{"review": {"secondLook": "off"}}');
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('may belong to a library');
    await scan('{"outside": "shown"}');
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).not.toContain('may belong to a library');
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
    const scan = linieWith({ ai }, 'scan', project, '--profile', 'core');
    await expect(scan).rejects.toThrow('Get one ready with: linie init');
  });

  it('shares its work with models use, which also gets a missing engine', async () => {
    expect(await linieWith({ ai }, 'models', 'use', 'test:here')).toBe(
      'Linie will review files with Here\n',
    );
    expect(prepared).toEqual(['test:here']);
    expect(asked).toEqual([]);
  });

  it('lists the models that are here, and the others only when asked', async () => {
    expect(await linieWith({ ai }, 'models', 'list')).toBe(
      [
        'test:here  Here  (installed)',
        '1 more model to download (--all)',
        'Get one with: linie models use <id>',
        '',
      ].join('\n'),
    );
    expect(await linieWith({ ai }, 'models', 'list', '--all')).toContain(
      'test:best  Best  (2.5 GB download, fits, recommended)',
    );
    // With none here, it shows where to start.
    models = [BEST];
    expect(await linieWith({ ai }, 'models', 'list')).toContain('recommended');
  });

  it('removes a model, or says why it stays', async () => {
    const removed: string[] = [];
    const done = async () => ({ ok: true as const, value: null });
    const managed: AiPort = {
      ...ai,
      library: () => ({
        list: async () => ({ ok: true, value: [] }),
        add: done,
        cancel: done,
        async remove(id) {
          if (id !== 'test:here')
            return { ok: false, error: { code: 'unknown', message: 'It is not here.' } };
          removed.push(id);
          return { ok: true, value: null };
        },
        reviewFiles: () => Promise.reject(new Error('not asked')),
        onChange: () => () => {},
        close: () => {},
      }),
    };
    expect(await linieWith({ ai: managed }, 'models', 'remove', 'test:here')).toBe(
      'Removed test:here\n',
    );
    expect(removed).toEqual(['test:here']);
    await expect(linieWith({ ai: managed }, 'models', 'remove', 'test:x')).rejects.toThrow(
      'It is not here.',
    );
  });

  it('adds a model of a command line, and uses it only when told that files may leave', async () => {
    const added: string[] = [];
    const cloud = {
      ...{ ...BEST, id: 'codex-cli:gpt-x', name: 'GPT X', installed: true, recommended: false },
      elsewhere: { runsOn: 'cloud' as const, who: 'OpenAI' },
    };
    const done = async () => ({ ok: true as const, value: null });
    const outside: AiPort = {
      ...ai,
      listModels: async () => [cloud],
      library: () => ({
        list: async () => ({ ok: true, value: [] }),
        ...{ add: done, cancel: done, remove: done },
        reviewFiles: () => Promise.reject(new Error('not asked')),
        onChange: () => () => {},
        close: () => {},
        commandLines: {
          look: async () => ({
            ok: true,
            value: [
              {
                ...{ id: 'codex-cli', label: 'Codex', company: 'OpenAI', state: 'ready' },
                problem: null,
                models: [{ id: 'gpt-x', label: 'GPT X', contextWindow: null, isHere: true }],
              },
              {
                ...{ id: 'anthropic-cli', label: 'Claude Code', company: 'Anthropic' },
                ...{ state: 'missing', problem: 'It is not installed.', models: [] },
              },
            ],
          }),
          async add(commandLine, id) {
            added.push(`${commandLine} ${id}`);
            return { ok: true, value: null };
          },
        },
      }),
    };
    const run = (...args: string[]) => linieWith({ ai: outside }, 'models', ...args);
    expect(await run('add')).toBe(
      [
        'Codex: sends what it reads to OpenAI',
        '  codex-cli:gpt-x  GPT X  (added)',
        'Claude Code: It is not installed.',
        '',
      ].join('\n'),
    );
    expect(await run('add', 'codex-cli:gpt-x')).toContain('--allow-elsewhere');
    expect(added).toEqual(['codex-cli gpt-x']);
    expect(await run('list')).toContain('not on this computer, sends files to OpenAI');
    await expect(run('use', 'codex-cli:gpt-x')).rejects.toThrow('what it reads is sent to OpenAI');
    expect(await run('use', 'codex-cli:gpt-x', '--allow-elsewhere')).toContain(
      'It sends their content to OpenAI, for every project',
    );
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
    expect(readFileSync(output, 'utf8')).toContain('> Lock the route.');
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
