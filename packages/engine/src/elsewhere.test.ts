import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AiLibraryModel } from '@bendyline/gezel-app-kit';
import { changeSettings, modelPlace } from '@bendyline/linie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiPort, AiRequest, LibraryHooks } from './ai/port.ts';
import { hideSecrets } from './analyzers/secrets.ts';
import { Engine } from './engine.ts';
import { scanReport } from './report/scan-report.ts';

const LOCAL = {
  ...{ id: 'llama-cpp:here', name: 'Here', installed: true, recommended: true },
  ...{ downloadBytes: null, fit: null, toolTurns: null },
};
const CLOUD = {
  ...{ ...LOCAL, id: 'codex-cli:gpt-x', name: 'GPT X', recommended: false },
  elsewhere: { runsOn: 'cloud' as const, who: 'OpenAI' },
};
const TOKEN = `ghp_${'aB3dE6gH9jK2mN5pQ8rS'.repeat(2).slice(0, 36)}`;
const KEY = ['MIIEvQIBADANBgkqhkiG9w0BAQEFAASC', 'BKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj'];

let scratch: string;
let engine: Engine;
let hooks: LibraryHooks;
let asked: AiRequest[];
let refusal: Error | null;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-elsewhere-')));
  mkdirSync(join(scratch, 'app'));
  asked = [];
  refusal = null;
  const ai: AiPort = {
    parallel: 1,
    listModels: async () => [LOCAL, CLOUD],
    prepareModel: async () => {},
    close: async () => {},
    runTurn: () => Promise.reject(new Error('A command line gets no tools')),
    library(given) {
      hooks = given;
      return { close: () => {} } as ReturnType<NonNullable<AiPort['library']>>;
    },
    async complete(request) {
      asked.push(request);
      if (refusal) throw refusal;
      const line = /^(\d+): (.*EVAL.*)$/m.exec(request.prompt);
      const concern = {
        ...{ line: Number(line?.[1]), quote: line?.[2], category: 'code-injection' },
        ...{ attack: 'Anyone can run it.', severity: 'high', title: 'Runs code' },
      };
      const isCheck = request.prompt.includes('Task: check a claim');
      const answer = isCheck
        ? { entryQuote: line?.[2], protectionQuote: 'none', reason: '', verdict: 'real' }
        : {
            ...{ purpose: 'A file.', untrustedInput: 'none', addressesReviewer: false },
            concerns: line ? [concern] : [],
          };
      return { text: JSON.stringify(answer), truncated: false };
    },
  };
  engine = new Engine({ home: join(scratch, 'home'), ai });
  engine.addFolder(join(scratch, 'app'));
  writeFileSync(
    join(scratch, 'app', 'api.js'),
    `const EVAL = run("${TOKEN}", input);\nconst key = \`-----BEGIN PRIVATE KEY-----\n${KEY.join('\n')}\n-----END PRIVATE KEY-----\`;\nnext();\n`,
  );
});
afterEach(async () => {
  await engine.close();
  rmSync(scratch, { recursive: true, force: true });
});

const agree = () => engine.setUpModel({ model: CLOUD.id, mayLeave: true, check: false });
const scan = (model?: string) =>
  engine.scan('app', { profile: 'project', ...(model ? { model } : {}) });

describe('a model that is not on this computer', () => {
  it('reads nothing until a person agrees', async () => {
    await expect(engine.setUpModel({ model: CLOUD.id })).rejects.toThrow('is sent to OpenAI');
    // Not by another way in either: a choice of the page, or one for a single scan.
    engine.settings = changeSettings(engine.settings, { model: CLOUD.id, modelName: 'GPT X' });
    await expect(scan()).rejects.toThrow('is sent to OpenAI');
    engine.settings = changeSettings(engine.settings, { model: LOCAL.id });
    await expect(scan(CLOUD.id)).rejects.toThrow('is sent to OpenAI');
    expect(asked).toEqual([]);
  });

  it('is never chosen by itself', () => {
    expect(engine.library).not.toBeNull();
    const added = { id: CLOUD.id, label: 'GPT X', runsOn: 'cloud' } as AiLibraryModel;
    hooks.onReady(added);
    expect(engine.settings.model).toBeNull();
    hooks.onReady({ ...added, runsOn: null });
    expect(engine.settings.model).toBeNull();
  });

  it('works only when asked from then on, and is forgotten with the next choice', async () => {
    engine.settings = changeSettings(engine.settings, { reviewWhen: 'always' });
    await agree();
    expect(engine.settings).toMatchObject({
      ...{ model: CLOUD.id, modelName: 'GPT X', reviewWhen: 'never' },
      elsewhere: { runsOn: 'cloud', who: 'OpenAI' },
    });
    await engine.setUpModel({ model: LOCAL.id, check: false });
    expect(engine.settings.elsewhere).toBeNull();
    await expect(scan(CLOUD.id)).rejects.toThrow('is sent to OpenAI');
  });

  it('gets no secret that the checks know, and its findings still match', async () => {
    await agree();
    await scan();
    const sent = asked.map(({ prompt }) => prompt).join('\n');
    expect(sent).toContain('ghp_…(40 characters hidden)');
    expect(sent).toContain('next();');
    for (const secret of [TOKEN, ...KEY]) expect(sent).not.toContain(secret);
    const { findings } = engine.result('app');
    expect(findings.find(({ rule }) => rule === 'ai/code-injection')).toMatchObject({ line: 1 });
  });

  it('sees the same file as before when it is on this computer', async () => {
    await scan(LOCAL.id);
    expect(asked[0]?.prompt).toContain(TOKEN);
  });

  it('cannot look into a project in a conversation, which takes tools', async () => {
    await scan(LOCAL.id);
    await agree();
    asked = [];
    const { id } = engine.startInvestigation('app');
    await expect(engine.investigate(id, 'What does it do?')).rejects.toThrow('cannot use tools');
    engine.settings = changeSettings(engine.settings, { model: LOCAL.id });
    const picked = engine.investigate(id, 'What does it do?', { model: CLOUD.id });
    await expect(picked).rejects.toThrow('cannot use tools');
    expect(asked).toEqual([]);
    expect(engine.investigation(id).turns).toEqual([]);
  });

  it('leaves a line in the network log for each question, also when it fails', async () => {
    await agree();
    await scan();
    const before = engine.downloader.history(50);
    expect(before).toHaveLength(asked.length);
    expect(before[0]).toMatchObject({
      ...{ method: 'ASK', url: `OpenAI, ${CLOUD.id}`, result: 'answered' },
      bytes: Buffer.byteLength(asked[0]?.prompt ?? ''),
    });
    writeFileSync(join(scratch, 'app', 'other.js'), 'EVAL(1)\n');
    refusal = new Error('Your plan is used up.');
    await scan();
    expect(engine.downloader.history(50).at(-1)?.result).toBe('Your plan is used up.');
    // No question moved to the model that is here.
    expect(new Set(asked.map(({ model }) => model))).toEqual(new Set([CLOUD.id]));
  });

  it('is named in the report, with who saw the code', async () => {
    await agree();
    await scan();
    const text = JSON.stringify(scanReport(engine.result('app'), { linieVersion: '1', now: 0 }));
    expect(text).toContain('An AI model (gpt-x at OpenAI, through Codex) read');
    expect(modelPlace('llama-cpp:qwen')).toBe('on this computer');
    // Better to say nothing than to say "here" of something new.
    expect(modelPlace('openai-compatible:qwen')).toBe('in an unknown place');
  });
});

describe('hiding secrets', () => {
  it('keeps every line where it was, with or without line numbers', () => {
    const numbered = [
      '1: -----BEGIN RSA PRIVATE KEY-----',
      ...KEY.map((line, index) => `${index + 2}: ${line}`),
      '4: -----END RSA PRIVATE KEY-----',
      '5: const aVeryLongNameForAVariable = 1;',
    ].join('\n');
    const hidden = hideSecrets(numbered);
    expect(hidden.split('\n')).toHaveLength(5);
    for (const line of KEY) expect(hidden).not.toContain(line);
    expect(hidden).toMatch(/^2: \(part of a private key hidden\)$/m);
    expect(hidden).toContain('5: const aVeryLongNameForAVariable = 1;');
  });

  it('hides a key that is written on one line', () => {
    const key = `"-----BEGIN PRIVATE KEY-----\\n${KEY.join('\\n')}\\n-----END PRIVATE KEY-----", keepThisLongIdentifier`;
    const hidden = hideSecrets(key);
    for (const line of KEY) expect(hidden).not.toContain(line);
    expect(hidden).toContain('keepThisLongIdentifier');
  });

  it('changes nothing else', () => {
    const text = 'const url = "https://example.com/a?b=c";\nconst token = readToken();\n';
    expect(hideSecrets(text)).toBe(text);
    // Hiding twice does no harm, which happens for files that a model reads.
    const once = hideSecrets(`a ${TOKEN} b`);
    expect(hideSecrets(once)).toBe(once);
  });
});
