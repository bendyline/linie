import { LinieError } from '@bendyline/linie';
import {
  type AiPort,
  type AiReply,
  chatRequest,
  readChatReply,
  runTurnAt,
} from '@bendyline/linie-engine/ai';
import { z } from 'zod';
import { ModelError } from './recording-port.ts';

export interface Endpoint {
  /** An OpenAI-compatible address that ends in `/v1`. */
  url: string;
  model: string;
  token?: string | undefined;
}

const MAX_REPLY_CHARS = 4_000_000;
const TIMEOUT_MS = 20 * 60_000;
/** A turn is many answers, and the tools in between. */
const TURN_TIMEOUT_MS = 60 * 60_000;

/** How Gezel names trouble with the engine or the computer. Other errors are the model's own. */
const NOT_THE_MODEL = new Set([
  'capacity_denied',
  'engine_busy',
  'engine_launch_failed',
  'engine_crashed',
  'engine_out_of_memory',
  'engine_not_ready',
  'model_not_ready',
]);

/**
 * Questions for a model behind an address on this computer: a trial Gezel, or
 * one that stands in front of a cloud model. Only the benchmark has this. The
 * app and the CLI reach models in one way, which offers none in the cloud.
 */
export function createEndpointPort(endpoint: Endpoint): AiPort {
  const base = loopback(endpoint.url);
  const { model, token } = endpoint;
  // Whether the endpoint runs turns shows only when one is asked for.
  const listing = {
    installed: true,
    downloadBytes: null,
    fit: null,
    recommended: true,
    toolTurns: null,
  };
  return {
    parallel: 1,
    listModels: async () => [{ id: model, name: model, ...listing }],
    prepareModel: async () => {},
    close: async () => {},
    async complete(request) {
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      const response = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        signal: request.signal ? AbortSignal.any([request.signal, timeout]) : timeout,
        headers: { 'content-type': 'application/json', ...headersFor(token) },
        redirect: 'error',
        body: JSON.stringify({
          ...chatRequest(request),
          // Node gives up on a reply that sends nothing for five minutes. A slow model needs longer.
          stream: true,
          stream_options: { include_usage: true },
        }),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
      }
      return readReply(response);
    },
    // Gezel runs the loop there, as it does in the app. Only a Gezel can: another endpoint has no turns.
    runTurn(request) {
      const timeout = AbortSignal.timeout(TURN_TIMEOUT_MS);
      const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
      return runTurnAt({ url: base, token }, { ...request, signal });
    },
  };
}

/**
 * Every question gets a connection of its own. Between two of them Linie can be busy for longer than
 * a server keeps a quiet one, above all with kept answers. The next question would then fail on a
 * connection that is gone, and its case would be left out.
 */
function headersFor(token: string | undefined): Record<string, string> {
  return { connection: 'close', ...(token && { authorization: `Bearer ${token}` }) };
}

/** Only this computer, so the benchmark cannot become a way to send code elsewhere by mistake. */
function loopback(address: string): string {
  const url = URL.canParse(address) ? new URL(address) : null;
  const isLocal = url && /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/.test(url.hostname);
  if (!isLocal || !/^https?:$/.test(url.protocol)) {
    throw new LinieError(`"${address}" is not an address on this computer`);
  }
  return url.href.replace(/\/+$/, '');
}

const ModelsSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      launch_context_window: z.int().positive().optional().catch(undefined),
      context_window: z.int().positive().optional().catch(undefined),
    }),
  ),
});

/** The size of the model's window in tokens, or null when the endpoint does not say. */
export async function contextWindow({ url, model, token }: Endpoint): Promise<number | null> {
  try {
    const response = await fetch(`${loopback(url)}/models`, {
      headers: headersFor(token),
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
    const { data } = ModelsSchema.parse(await response.json());
    const entry = data.find(({ id }) => id === model) ?? (data.length === 1 ? data[0] : undefined);
    return entry?.launch_context_window ?? entry?.context_window ?? null;
  } catch {
    return null;
  }
}

const ChunkSchema = z.object({
  choices: z
    .array(
      z.object({
        delta: z.object({ content: z.string().nullish() }).nullish(),
        finish_reason: z.string().nullish(),
      }),
    )
    .default([]),
  usage: z.unknown().optional(),
  error: z.object({ code: z.unknown().optional(), message: z.unknown().optional() }).nullish(),
});

/** Put a reply together from its events. A server may also send it whole. */
async function readReply(response: Response): Promise<AiReply> {
  const isStream = response.headers.get('content-type')?.includes('text/event-stream');
  const text = await readText(response);
  if (!isStream) return readChatReply(JSON.parse(text));

  let content = '';
  let finish: string | null = null;
  let usage: unknown = null;
  for (const line of text.split(/\r?\n/)) {
    const data = line.startsWith('data:') ? line.slice(5).trim() : '';
    if (!data || data === '[DONE]') continue;
    const chunk = ChunkSchema.parse(JSON.parse(data));
    if (chunk.error) {
      const code = String(chunk.error.code ?? '');
      const message = `${code} ${String(chunk.error.message ?? '')}`.trim().slice(0, 500);
      throw NOT_THE_MODEL.has(code) ? new Error(message) : new ModelError(message);
    }
    const [choice] = chunk.choices;
    content += choice?.delta?.content ?? '';
    finish = choice?.finish_reason ?? finish;
    usage = chunk.usage ?? usage;
  }
  if (finish === null) throw new Error('The reply ended early');
  return readChatReply({ choices: [{ message: { content }, finish_reason: finish }], usage });
}

async function readText(response: Response): Promise<string> {
  const decoder = new TextDecoder();
  let text = '';
  for await (const part of response.body ?? []) {
    text += decoder.decode(part, { stream: true });
    if (text.length > MAX_REPLY_CHARS) throw new Error('The reply is too long');
  }
  return text + decoder.decode();
}
