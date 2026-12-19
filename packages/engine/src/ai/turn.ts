import type { AppTurnTool, RunTurnInput, RunTurnResult } from '@bendyline/gezel-app-sdk';
import { LinieError } from '@bendyline/linie';
import type { TurnReply, TurnRequest } from './port.ts';

/**
 * A turn as Gezel's `runTurn` takes it. Gezel runs the model's loop; the
 * handlers below run in Linie. The app and the benchmark share this, so the
 * benchmark measures what people get.
 */
export function turnInput(request: TurnRequest): RunTurnInput {
  return {
    model: request.model,
    instructions: request.system,
    input: request.task,
    tools: request.tools.map(
      (tool): AppTurnTool => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema as Record<string, unknown>,
        ...(tool.core ? { core: true } : {}),
        handler: async (input, { budgetChars, signal }) => {
          const result = await tool.run(input, { budgetChars, signal });
          return {
            content: result.text,
            ...(result.isError ? { isError: true } : {}),
            ...(result.endTurn ? { endTurn: true } : {}),
          };
        },
      }),
    ),
    limits: { maxToolCalls: request.maxToolCalls, maxOutputTokens: request.maxTokens },
    // The same question should get the same answer.
    temperature: 0,
    ...(request.thinking ? {} : { reasoningEffort: 'none' as const }),
    // No `seed` yet: the Gezel that Linie pins refuses a turn with one, and
    // only its next release takes it (G-13 in the Gezel workstream).
  };
}

export function readTurnResult(result: RunTurnResult): TurnReply {
  return {
    text: result.text,
    finish: result.finishReason,
    tokens: {
      prompt: result.usage?.inputTokens ?? null,
      answer: result.usage?.outputTokens ?? null,
    },
  };
}

/** What Gezel says when a turn cannot run as asked. The rest are errors of the moment. */
const REFUSALS: Record<string, string> = {
  tool_loop_not_supported:
    'This model cannot use tools. Choose another, or a strategy without `"investigate": "tools"`.',
  tool_name_reserved: 'Gezel refused the name of one of Linie’s tools. This is a bug in Linie.',
  tool_surface_too_large:
    'The model’s window is too small for Linie’s tools. Choose a model with a larger window, or fewer tools.',
};

/** A turn that Gezel refused, as something a person can act on. */
export function turnError(error: unknown): unknown {
  const code = (error as { code?: unknown } | null)?.code;
  const known = typeof code === 'string' ? REFUSALS[code] : undefined;
  return known ? new LinieError(known) : error;
}

/**
 * One turn on a Gezel at an address on this computer, for the benchmark. The
 * address is an OpenAI-compatible one that ends in `/v1`.
 */
export async function runTurnAt(
  address: { url: string; token?: string | undefined },
  request: TurnRequest,
): Promise<TurnReply> {
  // Loaded only when a turn runs, because it is large.
  const { runTurn } = await import('@bendyline/gezel-app-sdk');
  const connection = {
    baseUrl: address.url.replace(/\/v1\/?$/, ''),
    token: () => address.token ?? '',
    fetch: globalThis.fetch,
  };
  try {
    const options = request.signal ? { signal: request.signal } : {};
    return readTurnResult(await runTurn(connection, turnInput(request), options));
  } catch (error) {
    throw turnError(error);
  }
}
