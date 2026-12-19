import { LinieError } from '@bendyline/linie';
import { describe, expect, it } from 'vitest';
import type { TurnRequest } from './port.ts';
import { readTurnResult, turnError, turnInput } from './turn.ts';

const request: TurnRequest = {
  model: 'local:qwen',
  system: 'You review.',
  task: 'Task: look.',
  tools: [
    {
      name: 'grep',
      description: 'Find lines.',
      inputSchema: { type: 'object', properties: {} },
      core: true,
      run: async (input, { budgetChars }) => ({ text: `${JSON.stringify(input)} ${budgetChars}` }),
    },
    {
      name: 'finish',
      description: 'End.',
      inputSchema: { type: 'object', properties: {} },
      run: async () => ({ text: 'Done.', endTurn: true }),
    },
    {
      name: 'read_lines',
      description: 'Read.',
      inputSchema: { type: 'object', properties: {} },
      run: async () => ({ text: 'There is no file.', isError: true }),
    },
  ],
  maxToolCalls: 32,
  maxTokens: 3000,
};

describe('a turn for Gezel', () => {
  it('asks for the same answer each time, without thinking unless the strategy lets it', () => {
    const input = turnInput(request);
    expect(input).toMatchObject({
      model: 'local:qwen',
      instructions: 'You review.',
      input: 'Task: look.',
      limits: { maxToolCalls: 32, maxOutputTokens: 3000 },
      temperature: 0,
      reasoningEffort: 'none',
    });
    expect(turnInput({ ...request, thinking: true })).not.toHaveProperty('reasoningEffort');
    // The Gezel that Linie pins refuses a turn with a seed.
    expect(turnInput({ ...request, seed: 7 })).not.toHaveProperty('seed');
  });

  it('hands Gezel Linie’s tools, which run here', async () => {
    const [grep, finish, read] = turnInput(request).tools ?? [];
    expect(grep).toMatchObject({ name: 'grep', description: 'Find lines.', core: true });
    expect(finish).not.toHaveProperty('core');
    const context = { budgetChars: 900, signal: new AbortController().signal } as never;
    expect(await grep?.handler({ pattern: 'x' }, context)).toEqual({
      content: '{"pattern":"x"} 900',
    });
    expect(await finish?.handler({}, context)).toEqual({ content: 'Done.', endTurn: true });
    expect(await read?.handler({}, context)).toEqual({
      content: 'There is no file.',
      isError: true,
    });
  });

  it('reads how the turn ended and what it took', () => {
    const result = {
      text: 'Finished.',
      finishReason: 'end_turn',
      usage: { inputTokens: 1200, outputTokens: 80 },
    } as never;
    expect(readTurnResult(result)).toEqual({
      text: 'Finished.',
      finish: 'end_turn',
      tokens: { prompt: 1200, answer: 80 },
    });
    expect(readTurnResult({ text: '', finishReason: 'tool_limit' } as never).tokens).toEqual({
      prompt: null,
      answer: null,
    });
  });

  it('says what to do when Gezel refuses a turn, and passes other errors on', () => {
    const refused = turnError(Object.assign(new Error('no'), { code: 'tool_loop_not_supported' }));
    expect(refused).toBeInstanceOf(LinieError);
    expect((refused as Error).message).toMatch(/cannot use tools.*"investigate": "tools"/);
    const other = Object.assign(new Error('busy'), { code: 'model_busy' });
    expect(turnError(other)).toBe(other);
    expect(turnError(null)).toBe(null);
  });
});
