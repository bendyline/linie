import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AiLibraryModel } from '@bendyline/gezel-app-kit';
import { changeSettings } from '@bendyline/linie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiPort, LibraryHooks } from './ai/port.ts';
import { Engine } from './engine.ts';

const model = (id: string) =>
  ({ id, label: `Model ${id}`, runsOn: 'this-computer' }) as AiLibraryModel;

describe('managing models', () => {
  let home: string;
  let engine: Engine;
  let hooks: LibraryHooks;
  let removed: string[];
  let opened: number;
  let closed: number;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'linie-library-'));
    removed = [];
    opened = 0;
    closed = 0;
    const started = async () => ({ ok: true as const, value: null });
    const ai: AiPort = {
      parallel: 1,
      listModels: async () => [],
      prepareModel: async () => {},
      complete: () => Promise.reject(new Error('not asked')),
      close: async () => {},
      library(given) {
        hooks = given;
        opened += 1;
        return {
          list: async () => ({ ok: true, value: [] }),
          add: started,
          cancel: started,
          async remove(id) {
            if (id === 'm:busy')
              return { ok: false, error: { code: 'rate-limited', message: 'It is answering.' } };
            removed.push(id);
            return { ok: true, value: null };
          },
          reviewFiles: () => Promise.reject(new Error('not asked')),
          onChange: () => () => {},
          close: () => {
            closed += 1;
          },
        };
      },
    };
    engine = new Engine({ home, ai });
  });
  afterEach(async () => {
    await engine.close();
    rmSync(home, { recursive: true, force: true });
  });

  it('opens one library, and closes it with the engine', async () => {
    expect(engine.library).toBe(engine.library);
    expect(opened).toBe(1);
    await engine.close();
    expect(closed).toBe(1);
    engine = new Engine({ home });
  });

  it('uses the first model that is added, and leaves the choice alone after that', () => {
    expect(engine.library).not.toBeNull();
    hooks.onReady(model('m:first'));
    expect(engine.settings).toMatchObject({ model: 'm:first', modelName: 'Model m:first' });
    hooks.onReady(model('m:second'));
    expect(engine.settings.model).toBe('m:first');
  });

  it('notes each download in the network log', () => {
    expect(engine.library).not.toBeNull();
    hooks.onStart(model('m:first'));
    expect(engine.downloader.history(10)).toMatchObject([
      { url: 'through Gezel', why: 'Download what m:first needs' },
    ]);
  });

  it('chooses no model any more once the chosen one is removed', async () => {
    engine.settings = changeSettings(engine.settings, { model: 'm:a', modelName: 'A' });
    await engine.removeModel('m:b');
    expect(engine.settings.model).toBe('m:a');
    await engine.removeModel('m:a');
    expect(engine.settings).toMatchObject({ model: null, modelName: null });
    expect(removed).toEqual(['m:b', 'm:a']);
  });

  it('says why a model stays, and keeps it chosen', async () => {
    engine.settings = changeSettings(engine.settings, { model: 'm:busy', modelName: 'Busy' });
    await expect(engine.removeModel('m:busy')).rejects.toThrow('It is answering.');
    expect(engine.settings.model).toBe('m:busy');
  });
});
