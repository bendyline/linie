import { hash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type AiPort, type AiReply, chatRequest } from '@bendyline/linie-engine/ai';

/** The host ended the answer because of what the model did. Any other error is not its fault. */
export class ModelError extends Error {}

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
  return {
    ...ai,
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
        calls.push({
          promptTokens: null,
          answerTokens: null,
          ms: since(),
          truncated: false,
          error: (error as Error).message.slice(0, 500) || 'It failed without saying why',
          isModelsFault: error instanceof ModelError,
        });
        throw error;
      }
    },
  };
}

function readSaved(file: string): Saved | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Saved;
  } catch {
    // Never asked, or stopped while writing.
    return null;
  }
}
