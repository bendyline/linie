import { fakeLibraryModel } from '@bendyline/gezel-app-kit/testing';
import { type HostEvent, type LinieHost, ModelRequestSchema } from '@bendyline/linie';
import { describe, expect, it } from 'vitest';
import { createHostLibrary } from './model-library.ts';

const MODEL = fakeLibraryModel({ id: 'llama-cpp:a', state: 'ready', sizeBytes: 5 });

function library(answer: () => unknown) {
  const asked: unknown[] = [];
  let listener: (event: HostEvent) => void = () => {};
  const host = {
    async manageModels(request) {
      asked.push(ModelRequestSchema.parse(request));
      return answer();
    },
    onEvent(next) {
      listener = next;
      return () => {};
    },
  } satisfies Partial<LinieHost>;
  return {
    asked,
    models: createHostLibrary(host as unknown as LinieHost),
    send: (event: HostEvent) => listener(event),
  };
}

describe("Linie's models as a library", () => {
  it('asks the app, in the words it accepts', async () => {
    const { models, asked } = library(() => ({ ok: true, value: null }));
    expect(await models.add('llama-cpp:a')).toEqual({ ok: true, value: null });
    await models.cancel('llama-cpp:a');
    await models.remove('llama-cpp:a');
    expect(asked).toEqual([
      { action: 'add', id: 'llama-cpp:a' },
      { action: 'cancel', id: 'llama-cpp:a' },
      { action: 'remove', id: 'llama-cpp:a' },
    ]);
  });

  it('takes a list only when it is one', async () => {
    expect(await library(() => ({ ok: true, value: [MODEL] })).models.list()).toEqual({
      ok: true,
      value: [MODEL],
    });
    for (const answer of [null, 'models', { ok: true, value: [{ id: 'a' }] }, { ok: false }]) {
      expect(await library(() => answer).models.list()).toMatchObject({
        ok: false,
        error: { message: 'Linie could not read the answer about models.' },
      });
    }
  });

  it('passes on why something was refused', async () => {
    const error = { code: 'rate-limited', message: 'It is answering.' };
    expect(await library(() => ({ ok: false, error })).models.remove('m')).toEqual({
      ok: false,
      error,
    });
    const broken = library(() => {
      throw new Error('The engine stopped');
    });
    expect(await broken.models.list()).toMatchObject({ error: { message: 'The engine stopped' } });
  });

  it('hears of changes to models, and of nothing else', () => {
    const { models, send } = library(() => null);
    const heard: unknown[] = [];
    models.onChange((change) => heard.push(change));
    send({ type: 'models', change: { kind: 'models' } });
    send({ type: 'models', change: { kind: 'explosion' } });
    send({ type: 'reference-done', error: null });
    expect(heard).toEqual([{ kind: 'models' }]);
  });
});
