import { join } from 'node:path';
import { LinieError } from '@bendyline/linie';
import type { AiPort } from './port.ts';

type Embedding = typeof import('@bendyline/gezel-app-sdk/host');
type Connection = Awaited<ReturnType<Embedding['connectDesktopEmbedding']>>;

/**
 * Models through a private Gezel host that runs inside this process. The host
 * is inference-only: it offers no tools, projects or web access, and only
 * models on this computer. It keeps its files in Linie's data directory and
 * can read, but not change, models the user already has in Gezel.
 */
export function createGezelPort(linieHome: string): AiPort {
  let connection: Promise<Connection> | null = null;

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
      }));
    },

    async prepareModel(id, options = {}) {
      const { models } = await connect();
      await models.prepare(id, {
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
    },

    async complete(request) {
      const { app } = await connect();
      const reply = await app.chat(
        {
          model: request.model,
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.prompt },
          ],
          // The same question should get the same answer.
          temperature: 0,
          max_tokens: request.maxTokens,
          reasoning_effort: 'none',
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'answer', schema: request.schema, strict: true },
          },
        },
        request.signal ? { signal: request.signal } : {},
      );
      const choice = reply.choices[0];
      const content = choice?.message.content;
      return {
        text: typeof content === 'string' ? content : '',
        truncated: choice?.finish_reason === 'length',
      };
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
