import { hash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  type AiPort,
  type AiReply,
  type KeptTurns,
  type TurnLog,
  type TurnReply,
  type TurnRequest,
  chatRequest,
} from '@bendyline/linie-engine/ai';

/** The host ended the answer because of what the model did. Any other error is not its fault. */
export class ModelError extends Error {}

/**
 * How Gezel names an answer that the model spoiled: it repeated itself until Gezel stopped it, or the
 * question does not fit its window. Left out of the score, a weak model would gain by failing.
 */
const SPOILED_BY_MODEL = new Set<unknown>(['output_aborted', 'context_length_exceeded']);

function isModelsFault(error: unknown): boolean {
  return (
    error instanceof ModelError || SPOILED_BY_MODEL.has((error as { code?: unknown } | null)?.code)
  );
}

/** One question that was asked, and what it took. */
export interface Call {
  promptTokens: number | null;
  answerTokens: number | null;
  ms: number;
  truncated: boolean;
  /** Why there was no reply. */
  error: string | null;
  isModelsFault: boolean;
}

interface Saved {
  reply: AiReply;
  ms: number;
}

/**
 * Keeps count of every question. With a folder it also keeps the answers, so
 * arms that ask the same thing share one answer and a stopped run continues.
 * A kept answer still counts for what it once took.
 */
export function recordCalls(ai: AiPort, calls: Call[], folder: string | null = null): AiPort {
  const runTurn = ai.runTurn?.bind(ai);
  return {
    ...ai,
    // A turn counts as one question. Kept turns are repeated by the engine, see `keepTurns`.
    ...(runTurn && {
      async runTurn(request: TurnRequest): Promise<TurnReply> {
        const started = performance.now();
        const since = () => Math.round(performance.now() - started);
        try {
          const reply = await runTurn(request);
          calls.push(turnCall(reply, since()));
          return reply;
        } catch (error) {
          calls.push(failedCall(error, since()));
          throw error;
        }
      },
    }),
    // With more at once, the time of a question would include waiting for the others.
    parallel: 1,
    // Several engines share one connection. The model was made ready before the first of them.
    prepareModel: async () => {},
    close: async () => {},
    async complete(request) {
      const key = hash('sha256', JSON.stringify(chatRequest(request)));
      const file = folder && join(folder, key.slice(0, 2), `${key}.json`);
      const note = ({ reply, ms }: Saved): AiReply => {
        calls.push({
          promptTokens: reply.tokens?.prompt ?? null,
          answerTokens: reply.tokens?.answer ?? null,
          ms,
          truncated: reply.truncated,
          error: null,
          isModelsFault: false,
        });
        return reply;
      };
      const earlier = file ? readSaved(file) : null;
      if (earlier) return note(earlier);

      const started = performance.now();
      const since = () => Math.round(performance.now() - started);
      try {
        const saved = { reply: await ai.complete(request), ms: since() };
        if (file) {
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, JSON.stringify(saved));
        }
        return note(saved);
      } catch (error) {
        calls.push(failedCall(error, since()));
        throw error;
      }
    },
  };
}

/**
 * Keeps turns with the answers, so that arms share them and a stopped run
 * continues. The engine repeats a kept turn only while Linie's tools still
 * return what they did. A repeated turn still counts for what it once took.
 */
export function keepTurns(calls: Call[], folder: string | null): KeptTurns | undefined {
  if (!folder) return undefined;
  const fileOf = (key: string) => join(folder, 'turns', key.slice(0, 2), `${key}.json`);
  return {
    get: (key) => readJson(fileOf(key)),
    put(key, log) {
      const file = fileOf(key);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(log));
    },
    repeated: (log: TurnLog) => calls.push(turnCall(log.reply, Math.round(log.ms))),
  };
}

function failedCall(error: unknown, ms: number): Call {
  return {
    promptTokens: null,
    answerTokens: null,
    ms,
    truncated: false,
    error: (error as Error).message.slice(0, 500) || 'It failed without saying why',
    isModelsFault: isModelsFault(error),
  };
}

function turnCall(
  reply: { finish: TurnReply['finish']; tokens?: TurnReply['tokens'] | undefined },
  ms: number,
): Call {
  return {
    promptTokens: reply.tokens?.prompt ?? null,
    answerTokens: reply.tokens?.answer ?? null,
    ms,
    truncated: reply.finish === 'length',
    error: null,
    isModelsFault: false,
  };
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    // Never run, or stopped while writing.
    return null;
  }
}

function readSaved(file: string): Saved | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Saved;
  } catch {
    // Never asked, or stopped while writing.
    return null;
  }
}
