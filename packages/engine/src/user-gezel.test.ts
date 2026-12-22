import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AiGezelLinkState } from '@bendyline/gezel-app-kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeGezel, runsTurns } from './ai/test-gezel.ts';
import { Engine } from './engine.ts';

const OWN = 'llama-cpp:own';
const CLOUD = 'openai:gpt-9';

/** What Linie's own engines were asked. The rest of the SDK is the real one. */
const own = vi.hoisted(() => ({ asked: [] as string[], starts: 0 }));
vi.mock('@bendyline/gezel-app-sdk/host', async (original) => {
  const sdk = await original<typeof import('@bendyline/gezel-app-sdk/host')>();
  return {
    ...sdk,
    connectDesktopEmbedding: async () => {
      own.starts += 1;
      return {
        mode: 'hosted',
        app: {
          activity: async () => ({ models: [], memory: null }),
          chat: async ({ model }: { model: string }) => {
            own.asked.push(model);
            const message = { role: 'assistant', content: REVIEW };
            return { choices: [{ index: 0, message, finish_reason: 'stop' }] };
          },
        },
        models: sdk.createModelManager({
          cancellation: 'observation',
          prepareAvailable: true,
          list: async () => [
            {
              ...{
                id: 'llama-cpp:own',
                object: 'model' as const,
                created: 0,
                owned_by: 'llama-cpp',
              },
              ...{ name: 'Own', availability: 'available' as const },
              ...{ locality: 'on-device' as const, runs_on: 'this-computer' as const },
            },
          ],
          prepare: async (id) => id,
        }),
        revoke: async () => {},
        close: async () => {},
      };
    },
  };
});

const REVIEW = JSON.stringify({
  ...{ purpose: 'A file.', untrustedInput: 'none', addressesReviewer: false, concerns: [] },
});

let scratch: string;
let gezel: FakeGezel;
let engine: Engine;

beforeEach(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-gezel-')));
  vi.stubEnv('GEZEL_HOME', join(scratch, 'gezel'));
  gezel = new FakeGezel(join(scratch, 'gezel'));
  gezel.answer = () => REVIEW;
  await gezel.open();
  Object.assign(own, { asked: [], starts: 0 });
  mkdirSync(join(scratch, 'app'));
  writeFileSync(join(scratch, 'app', 'api.js'), 'run(input);\n');
  engine = new Engine({ home: join(scratch, 'home') });
  engine.addFolder(join(scratch, 'app'));
});
afterEach(async () => {
  await engine.close();
  await gezel.close();
  vi.unstubAllEnvs();
  rmSync(scratch, { recursive: true, force: true });
});

const ids = async () => (await engine.ai.listModels()).map(({ id }) => id);
const agree = () => engine.setUpModel({ model: CLOUD, mayLeave: true, check: false });
const scan = () => engine.scan('app', { profile: 'project' });
const change = (text: string) => writeFileSync(join(scratch, 'app', 'api.js'), text);

describe("the user's own Gezel", () => {
  it('is left alone until the user connects it', async () => {
    expect(await ids()).toEqual([OWN]);
    expect(await engine.gezelState()).toEqual({ status: 'off' });
    expect(gezel.requests).toBe(0);
  });

  it('adds its models once the person approves Linie there', async () => {
    const states: AiGezelLinkState[] = [];
    engine.ai.gezel?.onState((state) => states.push(state));
    expect(await engine.connectGezel()).toEqual({ status: 'connected', version: '9.8.7' });
    expect(states).toContainEqual({ status: 'connecting', verificationCode: gezel.code });
    // Not the one that cannot keep to a form of answer.
    expect(await engine.ai.listModels()).toMatchObject([
      { id: OWN },
      { id: CLOUD, installed: true, elsewhere: { runsOn: 'cloud', who: 'OpenAI' } },
      { id: 'ollama:tiny', toolTurns: false },
    ]);
    expect(engine.downloader.history(5).at(-1)).toMatchObject({
      ...{ method: 'CONNECT', result: 'connected' },
    });
  });

  it('gets a picture only for a model on this computer that can see', async () => {
    const capabilities = {
      ...{ text: true, tools: true, images: true, foregroundOnly: false, structuredOutput: true },
    };
    gezel.models = [
      ...['cloud', 'this-computer'].map((runs_on) => ({
        ...{ id: `see:${runs_on}`, object: 'model', created: 0, owned_by: 'see', name: runs_on },
        ...{ availability: 'available', preparation: 'none', runs_on, capabilities },
        ...(runs_on === 'cloud' ? { company: 'OpenAI' } : { locality: 'on-device' }),
      })),
      ...gezel.models,
    ];
    await engine.connectGezel();
    const models = await engine.ai.listModels();
    expect(models.filter(({ seesPictures }) => seesPictures).map(({ id }) => id)).toEqual([
      'see:cloud',
      'see:this-computer',
    ]);
    const ask = (model: string) =>
      engine.ai.complete({
        ...{ model, system: 'Look.', prompt: 'What is it?', schema: {}, maxTokens: 9 },
        pictures: [Buffer.from('new')],
      });
    for (const id of ['see:cloud', CLOUD, 'ollama:tiny', 'unknown']) {
      await expect(ask(id), id).rejects.toThrow('Only a model on this computer');
    }
    expect(gezel.questions).toEqual([]);
    await ask('see:this-computer');
    expect(gezel.questions[0]?.messages.at(-1)?.content).toEqual([
      { type: 'image_url', image_url: { url: 'data:image/png;base64,bmV3' } },
      { type: 'text', text: 'What is it?' },
    ]);
  });

  it('keeps the permission in a file of the user alone, and asks only once', async () => {
    await engine.connectGezel();
    const file = join(scratch, 'home', 'gezel-permission');
    const permission = readFileSync(file, 'utf8').trim();
    expect(gezel.permissions).toEqual(new Set([permission]));
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(scratch, 'home', 'settings.json'), 'utf8')).not.toContain(permission);
    await engine.close();
    engine = new Engine({ home: join(scratch, 'home') });
    expect(await ids()).toContain(CLOUD);
    expect(gezel.requests).toBe(1);
  });

  it('is used when it opens later, without another click', async () => {
    await gezel.close();
    expect(await engine.connectGezel()).toEqual({ status: 'away', reason: 'not-running' });
    expect(engine.settings.useGezel).toBe(true);
    expect(await ids()).toEqual([OWN]);
    await gezel.open();
    // Linie has no permission yet, and never asks for one by itself.
    expect(await engine.gezelState()).toEqual({ status: 'away', reason: 'needs-approval' });
    await engine.connectGezel();
    await gezel.close();
    await engine.gezelState();
    await gezel.open();
    expect(await engine.gezelState()).toMatchObject({ status: 'connected' });
    expect(gezel.requests).toBe(1);
  });

  it('gets files for a cloud model only once the user agreed to that too', async () => {
    await engine.connectGezel();
    await expect(engine.setUpModel({ model: CLOUD })).rejects.toThrow('is sent to OpenAI');
    await agree();
    await scan();
    expect(gezel.questions[0]).toMatchObject({
      ...{ model: CLOUD, response_format: { type: 'json_schema' } },
    });
    expect(engine.downloader.history(5).at(-1)?.url).toBe(`OpenAI, ${CLOUD}`);
    // The same id for another company is something else than the user agreed to.
    engine.settings = { ...engine.settings, elsewhere: { runsOn: 'cloud', who: 'Someone' } };
    await expect(scan()).rejects.toThrow('is sent to OpenAI');
  });

  it('has no other model read files while it is closed', async () => {
    await engine.connectGezel();
    await engine.setUpModel({ model: OWN, check: false });
    await agree();
    await gezel.close();
    await expect(scan()).rejects.toThrow('GPT 9 is in Gezel, which Linie cannot reach now.');
    // Nor does work without being asked try it again and again.
    expect(await engine.isModelThere()).toBe(false);
    expect(own.asked).toEqual([]);
    expect(engine.settings.model).toBe(CLOUD);
    await gezel.open();
    expect(await engine.isModelThere()).toBe(true);
    await scan();
    expect(own.asked).toEqual([]);
    expect(gezel.questions.length).toBeGreaterThan(0);
  });

  it('leaves a model on this computer to Linie while it is closed', async () => {
    await engine.connectGezel();
    await engine.setUpModel({ model: OWN, check: false });
    await gezel.close();
    expect(await engine.isModelThere()).toBe(true);
    await scan();
    expect(own.asked).toContain(OWN);
  });

  it('does not take another model when Gezel is there without the chosen one', async () => {
    await engine.connectGezel();
    await engine.setUpModel({ model: OWN, check: false });
    await agree();
    gezel.models = [];
    await engine.close();
    engine = new Engine({ home: join(scratch, 'home') });
    await expect(scan()).rejects.toThrow('Gezel does not offer GPT 9 any more');
    expect(await engine.isModelThere()).toBe(false);
    expect(own.asked).toEqual([]);
  });

  it('stops when Gezel closes in the middle, and blames no file for it', async () => {
    await engine.connectGezel();
    await engine.setUpModel({ model: OWN, check: false });
    await agree();
    gezel.answer = () => {
      void gezel.close();
      throw new Error('closed');
    };
    await expect(scan()).rejects.toThrow('Gezel was closed');
    // No question moved to the model that is here.
    expect(own.asked).toEqual([]);
    expect(engine.filesToReview('app')).toBe(1);
  });

  it('stops then too when Linie could go on with the same model, until the next scan', async () => {
    gezel.models.push(runsTurns);
    await engine.connectGezel();
    await engine.setUpModel({ model: OWN, check: false });
    gezel.answer = () => {
      void gezel.close();
      throw new Error('closed');
    };
    await expect(scan()).rejects.toThrow('Gezel was closed');
    expect(own.asked).toEqual([]);
    await scan();
    expect(own.asked).toContain(OWN);
  });

  it('takes its models along when the user disconnects, and puts none in their place', async () => {
    await engine.connectGezel();
    await engine.setUpModel({ model: OWN, check: false });
    await agree();
    await engine.disconnectGezel();
    expect(engine.settings).toMatchObject({
      ...{ useGezel: false, model: null, modelName: null, elsewhere: null },
    });
    expect(gezel.permissions.size).toBe(0);
    expect(() => statSync(join(scratch, 'home', 'gezel-permission'))).toThrow();
    expect(await ids()).toEqual([OWN]);
  });

  it('is refused politely', async () => {
    gezel.approves = false;
    expect(await engine.connectGezel()).toEqual({ status: 'away', reason: 'declined' });
    expect(await ids()).toEqual([OWN]);
  });
});
