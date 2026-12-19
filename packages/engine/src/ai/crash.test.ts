import { describe, expect, it } from 'vitest';
import { againAfterCrash } from './crash.ts';

const CRASH = new Error(
  '[llama-cpp] on-device engine crashed (cuda-out-of-memory). It will restart on the next request.',
);

/** Fails with each error in turn, and then answers. */
function asking(...errors: Error[]) {
  const state = { asked: 0 };
  const ask = async () => {
    const error = errors[state.asked++];
    if (error) throw error;
    return 'answer';
  };
  return { state, ask };
}

describe('a question after a crash', () => {
  it.each([
    CRASH.message,
    'terminated',
    '[llama-cpp] /v1/chat/completions unreachable at http://127.0.0.1:60018: fetch failed',
  ])('is asked once more: %s', async (message) => {
    const { ask, state } = asking(new Error(message));
    expect(await againAfterCrash(ask)).toBe('answer');
    expect(state.asked).toBe(2);
  });

  it.each([
    ['the engine crashes again', [CRASH, CRASH], 'crashed', 2],
    ['something else is wrong', [new Error('No such model')], 'No such model', 1],
  ])('fails when %s', async (_name, errors, message, asked) => {
    const { ask, state } = asking(...errors);
    await expect(againAfterCrash(ask)).rejects.toThrow(message);
    expect(state.asked).toBe(asked);
  });

  it('is not asked again once the scan was stopped', async () => {
    const { ask, state } = asking(CRASH);
    await expect(againAfterCrash(ask, AbortSignal.abort())).rejects.toThrow();
    expect(state.asked).toBe(1);
  });
});
