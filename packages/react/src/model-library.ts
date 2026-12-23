import {
  type AiResult,
  type ModelLibrary,
  parseAiCommandLines,
  parseAiError,
  parseAiLibraryChange,
  parseAiLibraryModels,
  parseAiModelReview,
} from '@bendyline/gezel-app-kit';
import type { LinieHost, ModelRequest } from '@bendyline/linie';

/** Linie's models as the library that the parts of Gezel's app kit draw. */
export function createHostLibrary(host: LinieHost): ModelLibrary {
  const ask = async <T>(
    request: ModelRequest,
    read: (value: unknown) => T | undefined,
  ): Promise<AiResult<T>> => {
    const failed = (message: string): AiResult<T> => ({
      ok: false,
      error: { code: 'unknown', message },
    });
    try {
      const answer = (await host.manageModels(request)) as Partial<Record<string, unknown>> | null;
      if (answer?.ok === true) {
        const value = read(answer.value);
        if (value !== undefined) return { ok: true, value };
      }
      const error = answer?.ok === false ? parseAiError(answer.error) : null;
      return error ? { ok: false, error } : failed('Linie could not read the answer about models.');
    } catch (error) {
      return failed((error as Error).message);
    }
  };
  const change = (action: 'add' | 'cancel' | 'remove' | 'accept' | 'discard') => (id: string) =>
    ask({ action, id }, () => null);
  return {
    imports: {
      review: (reference, choice) =>
        ask(
          { action: 'review', reference, ...(choice ? { choice } : {}) },
          (value) => parseAiModelReview(value) ?? undefined,
        ),
      pickFiles: () =>
        ask({ action: 'pick-files' }, (value) =>
          // Null says that the user closed the picker.
          value === null ? null : (parseAiModelReview(value) ?? undefined),
        ),
      add: change('accept'),
      discard: change('discard'),
    },
    commandLines: {
      look: () =>
        ask(
          { action: 'look-for-command-lines' },
          (value) => parseAiCommandLines(value) ?? undefined,
        ),
      add: (commandLine, model) =>
        ask({ action: 'add-from-command-line', commandLine, model }, () => null),
    },
    list: () => ask({ action: 'list' }, (value) => parseAiLibraryModels(value) ?? undefined),
    add: change('add'),
    cancel: change('cancel'),
    remove: change('remove'),
    onChange: (listener) =>
      host.onEvent((event) => {
        const change = event.type === 'models' ? parseAiLibraryChange(event.change) : null;
        if (change) listener(change);
      }),
  };
}
