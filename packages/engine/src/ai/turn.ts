import type {
  AppTurnEvent,
  AppTurnMessage,
  AppTurnTool,
  RunTurnInput,
  RunTurnOptions,
  RunTurnResult,
} from '@bendyline/gezel-app-sdk';
import { LinieError } from '@bendyline/linie';
import type { TurnEvent, TurnMessage, TurnReply, TurnRequest } from './port.ts';

/**
 * A turn as Gezel's `runTurn` takes it. Gezel runs the model's loop; the
 * handlers below run in Linie. The app and the benchmark share this, so the
 * benchmark measures what people get.
 */
export function turnInput(request: TurnRequest): RunTurnInput {
  return {
    model: request.model,
    instructions: request.system,
    messages: (request.history ?? []).map(toWire),
    input: request.task,
    ...(request.context ? { context: request.context } : {}),
    ...(request.conversationId ? { conversationId: request.conversationId } : {}),
    tools: request.tools.map(
      (tool): AppTurnTool => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema as Record<string, unknown>,
        ...(tool.core ? { core: true } : {}),
        handler: async (input, { budgetChars, signal, callId }) => {
          const result = await tool.run(input, { budgetChars, signal, callId });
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

/** How to stop the turn, and where its events go. */
export function turnOptions(request: TurnRequest): RunTurnOptions {
  const { signal, onEvent } = request;
  return {
    ...(signal ? { signal } : {}),
    ...(onEvent
      ? {
          onEvent: (event: AppTurnEvent) => {
            const ours = fromWireEvent(event);
            if (ours) onEvent(ours);
          },
        }
      : {}),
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
    transcript: result.transcript.map(fromWire),
  };
}

/** Gezel's event, as Linie tells it. The end of the turn is the reply, not an event. */
export function fromWireEvent(event: AppTurnEvent): TurnEvent | null {
  switch (event.type) {
    case 'turn.started':
      return {
        type: 'started',
        contextWindow: event.contextWindow,
        maxOutputTokens: event.maxOutputTokens,
        toolListing: event.toolListing,
        history: { ...event.history },
      };
    case 'progress':
      return {
        type: 'progress',
        phase: event.progress.phase,
        outputTokens: event.progress.outputTokens,
      };
    case 'delta':
      return { type: 'delta', text: event.content };
    case 'notice':
      return { type: 'notice', code: event.code, message: event.message };
    case 'tool.started':
      return {
        type: 'tool-started',
        callId: event.callId,
        name: event.name,
        input: event.arguments,
        budgetChars: event.budgetChars,
      };
    case 'tool.finished':
      return {
        type: 'tool-finished',
        callId: event.callId,
        name: event.name,
        isError: event.isError,
        durationMs: event.durationMs,
        resultChars: event.resultChars,
        truncated: event.truncated,
      };
    case 'context':
      return {
        type: 'context',
        usedTokens: event.usedTokens,
        window: event.window,
        condensed: event.condensed,
      };
    default:
      return reasoningOf(event);
  }
}

/**
 * What the model thinks, which Gezel sends apart from the reply after 1.2.10.
 * The release Linie pins has no such event, so it is read by its shape.
 */
function reasoningOf(event: unknown): TurnEvent | null {
  if (typeof event !== 'object' || event === null) return null;
  const { type, content } = event as { type?: unknown; content?: unknown };
  return type === 'reasoning' && typeof content === 'string'
    ? { type: 'reasoning', text: content }
    : null;
}

function toWire(message: TurnMessage): AppTurnMessage {
  if (message.role !== 'assistant' || !message.toolCalls) return { ...message };
  return { ...message, toolCalls: message.toolCalls.map((call) => ({ ...call })) };
}

function fromWire(message: AppTurnMessage): TurnMessage {
  if (message.role === 'user') return { role: 'user', content: message.content };
  if (message.role === 'tool') {
    return { role: 'tool', toolCallId: message.toolCallId, content: message.content };
  }
  return {
    role: 'assistant',
    content: message.content,
    ...(message.toolCalls
      ? {
          toolCalls: message.toolCalls.map(({ id, name, arguments: input }) => ({
            id,
            name,
            arguments: input,
          })),
        }
      : {}),
  };
}

/** What Gezel says when a turn cannot run as asked. The rest are errors of the moment. */
const REFUSALS: Record<string, string> = {
  tool_loop_not_supported:
    'This model cannot use tools. Choose another, or a strategy without `"investigate": "tools"`.',
  tool_name_reserved: 'Gezel refused the name of one of Linie’s tools. This is a bug in Linie.',
  tool_surface_too_large:
    'The model’s window is too small for Linie’s tools. Choose a model with a larger window, or fewer tools.',
  turn_busy: 'This conversation is still answering. Wait for it, or stop it.',
  context_length_exceeded:
    'The conversation no longer fits in the model’s window. Start a new one, or choose a model with a larger window.',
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
    return readTurnResult(await runTurn(connection, turnInput(request), turnOptions(request)));
  } catch (error) {
    throw turnError(error);
  }
}
