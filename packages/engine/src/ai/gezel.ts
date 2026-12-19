import { join } from 'node:path';
import { AiHostError, createModelLibrary } from '@bendyline/gezel-app-kit/host';
import type { ModelListEntry } from '@bendyline/gezel-app-sdk';
import { type AiActivity, type Elsewhere, LinieError } from '@bendyline/linie';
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
type TellsActivity = {
  readAiActivity?(app: Connection['app'] | null): Promise<AiActivity | null>;
};

/**
 * Models through a private Gezel host that runs inside this process. The host
 * is inference-only: it offers no tools of its own, projects or web access. Its
 * models are on this computer, or belong to a command line that the user is signed
 * in to (decision 0012), which it starts without any tools. In a turn, it runs the model's loop and calls
 * back the tools that Linie hands it. It keeps its files in Linie's data
 * directory and can read, but not change, models the user already has in Gezel.
 */
export function createGezelPort(linieHome: string): AiPort {
  let connection: Promise<Connection> | null = null;
  /** Gezel refuses to prepare a model twice at once. */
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
  const listKnown = async () => (await (await connect()).models.list()).filter(isKnown);

  return {
    // Gezel runs about this many at once when memory allows, and queues the rest.
    parallel: 3,

    async listModels() {
      const models = await listKnown();
      const listed = new Set(models.map(({ id }) => id));
      return models.flatMap((model) => [
        {
          id: model.id,
          name: model.name,
          installed: model.availability === 'available',
          downloadBytes: model.download_bytes ?? null,
          fit: model.fit?.label ?? null,
          recommended: model.recommendation?.recommended ?? false,
          toolTurns: model.tool_loop ? model.tool_loop.supported : null,
          ...(isHere(model) ? {} : { elsewhere: placeOf(model) }),
        },
        // The same model for another engine, which Gezel does not suggest by itself.
        ...(model.builds ?? [])
          .filter(({ id, usable }) => usable && !listed.has(id))
          .map((build) => ({
            id: build.id,
            name: model.name,
            installed: false,
            downloadBytes: build.download_bytes ?? null,
            fit: build.fit?.label ?? null,
            recommended: false,
            // Gezel says it only for the engine it suggests.
            toolTurns: null,
          })),
      ]);
    },

    library({ onStart, onReady }) {
      return createModelLibrary({
        async models() {
          const { models } = await connect().catch((error: Error) => {
            // Linie's own sentence. The kit would say something more general.
            throw new AiHostError('provider-unavailable', error.message);
          });
          return { ...models, list: async () => (await models.list()).filter(isKnown) };
        },
        wording: { appName: 'Linie' },
        // The desktop app has the file picker, in another process.
        imports: {},
        commandLines: true,
        onStart,
        onReady,
      });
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

    async activity(usesModel) {
      // Only to look must not start the host, which is large. Without one, Gezel still says what
      // other programs use of the memory that a model would need.
      const open = await connection?.catch(() => null);
      if (!open && !usesModel) return { models: [], memory: null };
      const { readAiActivity } = (await loadGezel()) as Embedding & TellsActivity;
      const answer = await readAiActivity?.(open?.app ?? null);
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

/**
 * A model on this computer, or of a command line. The host offers no others, and
 * a new kind has to be thought about first: checking again costs nothing.
 */
function isKnown(model: ModelListEntry): boolean {
  return isHere(model) || model.source === 'cli';
}

function placeOf({ runs_on, company }: ModelListEntry): Elsewhere {
  return {
    runsOn: runs_on === 'local-network' ? runs_on : 'cloud',
    who: company ?? 'an unknown company',
  };
}

function isHere(model: ModelListEntry): boolean {
  return model.locality === 'on-device' && (model.runs_on ?? 'this-computer') === 'this-computer';
}

/** Loaded only when AI is used or watched, because it is large. */
async function loadGezel(): Promise<Embedding> {
  // Gezel reads this once, when it loads. Its progress notes would fill the terminal.
  process.env.GEZEL_LOG_LEVEL ??= 'silent';
  process.env.GEZEL_LLAMA_NUM_CTX ??= String(WINDOW_TOKENS);
  return import('@bendyline/gezel-app-sdk/host');
}

async function start(home: string): Promise<Connection> {
  const { connectDesktopEmbedding } = await loadGezel();
  return connectDesktopEmbedding(
    {
      appId: 'linie',
      appName: 'Linie',
      // Always the private host, never the Gezel the user may have running.
      adoptUserDaemon: false,
      host: { home, logger: {}, commandLines: true },
      // A private host needs no saved permission.
      tokenStorage: { save: () => {} },
    },
    { interactive: false },
  );
}
