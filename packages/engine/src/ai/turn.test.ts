import { LinieError } from '@bendyline/linie';
import { describe, expect, it } from 'vitest';
import type { TurnRequest } from './port.ts';
import { readTurnResult, turnError, turnInput, turnOptions } from './turn.ts';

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
    const context = {
      budgetChars: 900,
      signal: new AbortController().signal,
      callId: 'c9',
    } as never;
    expect(await grep?.handler({ pattern: 'x' }, context)).toEqual({
      content: '{"pattern":"x"} 900',
    });
    expect(await finish?.handler({}, context)).toEqual({ content: 'Done.', endTurn: true });
    expect(await read?.handler({}, context)).toEqual({
      content: 'There is no file.',
      isError: true,
    });
  });

  it('reads how the turn ended, what it took, and what to keep of it', () => {
    const transcript = [
      { role: 'user', content: 'Why?' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'c1', name: 'grep', arguments: '{"pattern":"x"}' }],
      },
      { role: 'tool', toolCallId: 'c1', content: 'No line contains it.' },
      { role: 'assistant', content: 'Finished.' },
    ];
    const result = {
      text: 'Finished.',
      finishReason: 'end_turn',
      usage: { inputTokens: 1200, outputTokens: 80 },
      transcript,
    } as never;
    expect(readTurnResult(result)).toEqual({
      text: 'Finished.',
      finish: 'end_turn',
      tokens: { prompt: 1200, answer: 80 },
      transcript,
    });
    const bare = { text: '', finishReason: 'tool_limit', transcript: [] } as never;
    expect(readTurnResult(bare).tokens).toEqual({ prompt: null, answer: null });
  });

  it('carries a conversation: what was said, facts for this turn, and its id', () => {
    const history = [
      { role: 'user' as const, content: 'Is /export open?' },
      { role: 'assistant' as const, content: 'Yes.' },
    ];
    expect(
      turnInput({
        ...request,
        history,
        context: 'Attached: app.log',
        conversationId: 'abcdefgh-1',
      }),
    ).toMatchObject({
      messages: history,
      context: 'Attached: app.log',
      conversationId: 'abcdefgh-1',
    });
    const plain = turnInput(request);
    expect(plain.messages).toEqual([]);
    expect(plain).not.toHaveProperty('context');
    expect(plain).not.toHaveProperty('conversationId');
  });

  it('tells what happens while the turn runs, as Linie says it', () => {
    const seen: unknown[] = [];
    const { onEvent, signal } = turnOptions({ ...request, onEvent: (event) => seen.push(event) });
    expect(signal).toBeUndefined();
    for (const event of [
      {
        type: 'turn.started',
        turnId: 't',
        protocol: 1,
        model: 'm',
        contextWindow: 32768,
        maxOutputTokens: 3000,
        toolListing: 'compact',
        history: { kept: 4, trimmed: 2, condensed: 0 },
      },
      { type: 'reasoning', content: 'Look for x.' },
      { type: 'delta', content: 'It is ' },
      {
        type: 'tool.started',
        callId: 'c1',
        name: 'grep',
        arguments: { pattern: 'x' },
        ordinal: 1,
        budgetChars: 9000,
        timeoutMs: 1000,
      },
      {
        type: 'tool.finished',
        callId: 'c1',
        name: 'grep',
        isError: false,
        durationMs: 5,
        resultChars: 40,
        truncated: false,
      },
      {
        type: 'done',
        finishReason: 'stop',
        text: '',
        usage: null,
        transcript: { append: [], complete: true },
      },
    ]) {
      onEvent?.(event as never);
    }
    expect(seen).toEqual([
      {
        type: 'started',
        contextWindow: 32768,
        maxOutputTokens: 3000,
        toolListing: 'compact',
        history: { kept: 4, trimmed: 2, condensed: 0 },
      },
      { type: 'reasoning', text: 'Look for x.' },
      { type: 'delta', text: 'It is ' },
      {
        type: 'tool-started',
        callId: 'c1',
        name: 'grep',
        input: { pattern: 'x' },
        budgetChars: 9000,
      },
      {
        type: 'tool-finished',
        callId: 'c1',
        name: 'grep',
        isError: false,
        durationMs: 5,
        resultChars: 40,
        truncated: false,
      },
    ]);
    expect(turnOptions(request)).toEqual({});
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
