import { join } from 'node:path';
import type { AiGezelLinkState } from '@bendyline/gezel-app-kit';
import { AiHostError, createModelLibrary } from '@bendyline/gezel-app-kit/host';
import type { ModelListEntry } from '@bendyline/gezel-app-sdk';
import type { GezelLink, LinkedEmbedding } from '@bendyline/gezel-app-sdk/host';
import { type Elsewhere, LinieError } from '@bendyline/linie';
import { chatRequest, readChatReply } from './chat.ts';
import { againAfterCrash } from './crash.ts';
import { gezelPermission } from './gezel-permission.ts';
import { createQueue } from './in-turn.ts';
import { type AiPort, ModelGoneError } from './port.ts';
import { readTurnResult, turnError, turnInput, turnOptions } from './turn.ts';

type Embedding = typeof import('@bendyline/gezel-app-sdk/host');
/**
 * Enough for every question Linie asks. Gezel would otherwise make room for
 * one very long conversation, and then questions wait for each other.
 */
const WINDOW_TOKENS = 32_768;

/** Codes of the SDK for a model in the user's Gezel that is not there any more. */
const GONE: Readonly<Record<string, string>> = {
  gezel_away:
    'Gezel was closed, so its model cannot answer. Linie does not go on with another one by itself. Scan again to continue where it stopped.',
  model_unavailable:
    'Gezel does not offer the model any more. Linie does not go on with another one by itself.',
};

type Connection = Awaited<ReturnType<Embedding['connectDesktopEmbedding']>>;
type Host = NonNullable<Parameters<Embedding['connectDesktopEmbedding']>[0]['host']>;

export interface GezelPortOptions {
  /** Whether the user wants their own Gezel used too. Asked at each first use. */
  usesGezel?: () => boolean;
  /** The folder of the engines that came with the app. Without it, Gezel downloads one when needed. */
  nativeEngines?: string | undefined;
}

/**
 * Models through a private Gezel host that runs inside this process. The host
 * is inference-only: it offers no tools of its own, projects or web access. Its
 * models are on this computer, or belong to a command line that the user is signed
 * in to (decision 0012), which it starts without any tools. In a turn, it runs the model's loop and calls
 * back the tools that Linie hands it. It keeps its files in Linie's data
 * directory and can read, but not change, models the user already has in Gezel.
 *
 * Beside it, the user can let Linie use the Gezel that they have open (decision 0017). Its models
 * join the list while it is there. Linie runs a model on this computer itself when it is not, but
 * never changes to another model, nor to its own host in the middle of a scan.
 */
export function createGezelPort(linieHome: string, options: GezelPortOptions = {}): AiPort {
  let connection: Promise<Connection> | null = null;
  let opened: Promise<{ link: GezelLink; models: LinkedEmbedding }> | null = null;
  let tell: (state: AiGezelLinkState) => void = () => {};
  /** Gezel refuses to prepare a model twice at once. */
  const inTurn = createQueue();

  const connect = () => {
    connection ??= start(join(linieHome, 'gezel'), options.nativeEngines).catch((error) => {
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

  const open = () => {
    opened ??= loadGezel().then(({ createGezelLink, createLinkedEmbedding }) => {
      const link = createGezelLink({
        appId: 'linie',
        appName: 'Linie',
        tokenStorage: gezelPermission(linieHome),
        onState: (state) => tell(state),
      });
      const models = createLinkedEmbedding({
        own: connect,
        link,
        minContextWindow: WINDOW_TOKENS,
        usesTurns: true,
        // A scan that began in Gezel ends with it, also where the same model could go on here.
        staysInGezel: true,
      });
      return { link, models };
    });
    opened.catch(() => {
      opened = null;
    });
    return opened;
  };
  /**
   * Both places that models come from. The first use looks for the user's Gezel. So does each list,
   * as Gezel may have opened since: the SDK by itself waits a little before it looks again.
   */
  const embedding = async (isListing = false) => {
    const { link, models } = await open();
    const { status } = link.state;
    const isUnseen = status === 'off' || (isListing && status === 'away');
    if (isUnseen && options.usesGezel?.()) await link.resume();
    return models;
  };
  const listKnown = async () => {
    const models = await (await embedding(true)).models();
    return (await models.list()).filter(isKnown);
  };
  /** Nothing can be hidden in a picture, so none leaves the computer, whoever asks (decision 0020). */
  const mustSeeHere = async (id: string) => {
    const model = (await listKnown()).find((known) => known.id === id);
    if (!model || !isHere(model) || model.capabilities?.images !== true) {
      throw new LinieError('Only a model on this computer that can see gets a picture');
    }
  };
  const away = async (act: (link: GezelLink) => Promise<AiGezelLinkState>) => {
    try {
      return await act((await open()).link);
    } catch (error) {
      return { status: 'away', reason: 'failed', message: (error as Error).message } as const;
    }
  };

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
          ...(model.capabilities && { seesPictures: model.capabilities.images === true }),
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
          const models = await embedding()
            .then((both) => both.models())
            .catch((error: Error) => {
              // Linie's own sentence. The kit would say something more general.
              throw new AiHostError('provider-unavailable', error.message);
            });
          return { ...models, list: listKnown };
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
      const models = await embedding();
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
      const models = await embedding();
      const options = request.signal ? { signal: request.signal } : {};
      if (request.pictures?.length) await mustSeeHere(request.model);
      const ask = () => models.chat(chatRequest(request), options);
      const reply = await againAfterCrash(ask, request.signal).catch((error) => {
        const why = GONE[String((error as { code?: unknown }).code)];
        throw why ? new ModelGoneError(why) : error;
      });
      return readChatReply(reply);
    },

    // Not asked again after a crash here: the tools have run by then, and only the caller can start them afresh.
    async runTurn(request) {
      const models = await embedding();
      try {
        return readTurnResult(await models.runTurn(turnInput(request), turnOptions(request)));
      } catch (error) {
        throw turnError(error);
      }
    },

    async activity(usesModel) {
      // Only to look must not start the host, which is large. Without one, Gezel still says what
      // other programs use of the memory that a model would need.
      if (!connection && !usesModel) return { models: [], memory: null };
      const answer = await (await open()).models.activity();
      if (!answer) return null;
      // The SDK leaves a missing name undefined. Linie leaves it out.
      const models = answer.models.map(({ name, ...model }) => (name ? { ...model, name } : model));
      return { ...answer, models };
    },

    gezel: {
      connect: () => away((link) => link.connect()),
      resume: () => away((link) => link.resume()),
      disconnect: async () => (await open()).link.disconnect(),
      onState: (listener) => {
        tell = listener;
      },
    },

    async close() {
      const both = await opened?.catch(() => null);
      opened = null;
      connection = null;
      await both?.models.close();
      await both?.link.close();
    },
  };
}

/**
 * A model on this computer, of a command line, or elsewhere through the user's Gezel. One of
 * those has to keep to a form of answer, as Linie cannot read any other. A new kind has to be
 * thought about first: checking again costs nothing.
 */
function isKnown(model: ModelListEntry): boolean {
  if (isHere(model) || model.source === 'cli') return true;
  const isElsewhere = model.runs_on === 'cloud' || model.runs_on === 'local-network';
  return isElsewhere && model.capabilities?.structuredOutput === true;
}

function placeOf({ runs_on, company }: ModelListEntry): Elsewhere {
  return runs_on === 'local-network'
    ? { runsOn: runs_on, who: company ?? 'a server in your network' }
    : { runsOn: 'cloud', who: company ?? 'an unknown company' };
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

/**
 * The installed app runs only the engines that came with it, and Gezel then downloads nothing that
 * can run, only models (decision 0023). Each engine has to be the exact file that this version of Gezel expects.
 */
async function cameWithTheApp(nativeBinDir: string): Promise<Host> {
  const gezel = await import('@bendyline/gezel-inference');
  return {
    nativeBinDir,
    distributionProfile: 'store',
    serviceModule: {
      startService: gezel.startService,
      // By default this also asks Apple about the app around the engines, which macOS has done by
      // the time that Linie runs, and which a build that is only tested here cannot pass.
      verifyNativeBinaries: ({ candidates }) =>
        gezel.verifyNativeBinaries({ candidates, allowStandaloneMacPayload: true }),
    },
  };
}

async function start(home: string, nativeEngines: string | undefined): Promise<Connection> {
  const { connectDesktopEmbedding } = await loadGezel();
  return connectDesktopEmbedding(
    {
      appId: 'linie',
      appName: 'Linie',
      // Always the private host, never the Gezel the user may have running.
      adoptUserDaemon: false,
      host: {
        home,
        logger: {},
        commandLines: true,
        ...(nativeEngines && (await cameWithTheApp(nativeEngines))),
      },
      // A private host needs no saved permission.
      tokenStorage: { save: () => {} },
    },
    { interactive: false },
  );
}
