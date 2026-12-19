import { join } from 'node:path';
import { type AiActivity, LinieError } from '@bendyline/linie';
import { chatRequest, readChatReply } from './chat.ts';
import { againAfterCrash } from './crash.ts';
import { createQueue } from './in-turn.ts';
import type { AiPort } from './port.ts';
import { readTurnResult, turnError, turnInput, turnOptions } from './turn.ts';

type Embedding = typeof import('@bendyline/gezel-app-sdk/host');
/**
 * Enough for every question Linie asks. Gezel would otherwise make room for
 * one very long conversation, and then questions wait for each other.
 */
const WINDOW_TOKENS = 32_768;

type Connection = Awaited<ReturnType<Embedding['connectDesktopEmbedding']>>;
/**
 * Not in the SDK that Linie pins, but in the next one, which a linked Gezel
 * checkout already has. See G-12 in the Gezel workstream.
 */
type TellsActivity = { activity?(): Promise<AiActivity | null> };

/**
 * Models through a private Gezel host that runs inside this process. The host
 * is inference-only: it offers no tools of its own, projects or web access, and
 * only models on this computer. In a turn, it runs the model's loop and calls
 * back the tools that Linie hands it. It keeps its files in Linie's data
 * directory and can read, but not change, models the user already has in Gezel.
 */
export function createGezelPort(linieHome: string): AiPort {
  let connection: Promise<Connection> | null = null;
  /** Gezel refuses to prepare a model while it is busy with another, or the same one. */
  const inTurn = createQueue();

  const connect = () => {
    connection ??= start(join(linieHome, 'gezel')).catch((error) => {
      connection = null;
      const { message } = error as Error;
      throw new LinieError(
        message.includes('already running')
          ? 'Linie is already using a model in another window or terminal. Try again when it is done.'
          : `Gezel's model host did not start: ${message}`,
      );
    });
    return connection;
  };
  const listLocal = async () => {
    const models = await (await connect()).models.list();
    // The host promises this already. Checking again costs nothing.
    return models.filter((model) => model.locality === 'on-device');
  };

  return {
    // Gezel runs about this many at once when memory allows, and queues the rest.
    parallel: 3,

    async listModels() {
      return (await listLocal()).map((model) => ({
        id: model.id,
        name: model.name,
        installed: model.availability === 'available',
        downloadBytes: model.download_bytes ?? null,
        fit: model.fit?.label ?? null,
        recommended: model.recommendation?.recommended ?? false,
        toolTurns: model.tool_loop ? model.tool_loop.supported : null,
      }));
    },

    async prepareModel(id, options = {}) {
      const { models } = await connect();
      await inTurn(() => {
        options.signal?.throwIfAborted();
        return models.prepare(id, {
          allowDownload: true,
          ...(options.signal && { signal: options.signal }),
          onProgress: ({ percent, bytesWritten, totalBytes, message }) => {
            const done = bytesWritten ?? 0;
            options.onProgress?.({
              message,
              percent: (totalBytes ? (100 * done) / totalBytes : percent) ?? null,
              bytes: totalBytes ? { done, total: totalBytes } : null,
            });
          },
        });
      });
    },

    async complete(request) {
      const { app } = await connect();
      const options = request.signal ? { signal: request.signal } : {};
      const ask = () => app.chat(chatRequest(request), options);
      return readChatReply(await againAfterCrash(ask, request.signal));
    },

    // Not asked again after a crash here: the tools have run by then, and only the caller can start them afresh.
    async runTurn(request) {
      const { app } = await connect();
      try {
        return readTurnResult(await app.runTurn(turnInput(request), turnOptions(request)));
      } catch (error) {
        throw turnError(error);
      }
    },

    async activity() {
      // Only to look must not start the host, which is large.
      const open = await connection?.catch(() => null);
      if (!open) return { models: [], memory: null };
      const answer = await (open.app as Connection['app'] & TellsActivity).activity?.();
      if (!answer) return null;
      // The SDK leaves a missing name undefined. Linie leaves it out.
      const models = answer.models.map(({ name, ...model }) => (name ? { ...model, name } : model));
      return { ...answer, models };
    },

    async close() {
      const open = connection;
      connection = null;
      await (await open?.catch(() => null))?.close();
    },
  };
}

async function start(home: string): Promise<Connection> {
  // Gezel reads this once, when it loads. Its progress notes would fill the terminal.
  process.env.GEZEL_LOG_LEVEL ??= 'silent';
  process.env.GEZEL_LLAMA_NUM_CTX ??= String(WINDOW_TOKENS);
  // Loaded only when AI is used, because it is large.
  const { connectDesktopEmbedding } = await import('@bendyline/gezel-app-sdk/host');
  return connectDesktopEmbedding(
    {
      appId: 'linie',
      appName: 'Linie',
      // Always the private host, never the Gezel the user may have running.
      adoptUserDaemon: false,
      host: { home, logger: {} },
      // A private host needs no saved permission.
      tokenStorage: { save: () => {} },
    },
    { interactive: false },
  );
}
