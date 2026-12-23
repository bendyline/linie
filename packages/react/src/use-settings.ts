import type { AiModelTransfer, ModelLibrary } from '@bendyline/gezel-app-kit';
import {
  type LinieHost,
  type Settings,
  type SettingsChanges,
  changeSettings,
  withoutGezel,
} from '@bendyline/linie';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createHostLibrary } from './model-library.ts';

export interface SettingsControl {
  /** Null until they are loaded. */
  settings: Settings | null;
  library: ModelLibrary;
  /** How far the download of a model is. Null while there is none. */
  download: AiModelTransfer | null;
  /** A download ended badly, and nobody has looked why. The list of models says it. */
  hasFailedDownload: boolean;
  /** Why the last change did not work. */
  problem: string | null;
  change(changes: SettingsChanges): Promise<void>;
  /** Start or stop using the user's own Gezel. Gezel itself asks them to approve it. */
  connectGezel(isOn: boolean): Promise<void>;
  /** Load them again, after the app changed them on the user's word, such as by allowing a program. */
  reload(): Promise<void>;
  /** Somebody looks at the settings now. */
  look(): void;
}

/**
 * The settings, and the models that belong to them. The app holds them for as
 * long as it is open. Downloads go on without the window, and show up here
 * again through their events.
 */
export function useSettings(host: LinieHost): SettingsControl {
  const library = useMemo(() => createHostLibrary(host), [host]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [download, setDownload] = useState<AiModelTransfer | null>(null);
  const [hasFailedDownload, setHasFailedDownload] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(
    () => host.getSettings().then(setSettings, (error: Error) => setProblem(error.message)),
    [host],
  );
  useEffect(() => {
    void load();
    return library.onChange(async (change) => {
      if (change.kind === 'progress') return setDownload(change.transfer);
      setDownload(null);
      // The first model that is added becomes the chosen one.
      void load();
      const models = await library.list();
      setHasFailedDownload(
        models.ok && models.value.some((model) => model.problem && model.state !== 'unavailable'),
      );
    });
  }, [library, load]);

  const change = async (changes: SettingsChanges) => {
    setProblem(null);
    // Show it at once, but not a model: the app may ask about it first, and the user may refuse.
    if (changes.model === undefined)
      setSettings((current) => current && changeSettings(current, changes));
    const failed = await host.changeSettings(changes).then(
      () => false,
      (error: Error) => {
        setProblem(error.message);
        return true;
      },
    );
    if (failed || changes.model !== undefined) await load();
  };
  const connectGezel = async (isOn: boolean) => {
    setProblem(null);
    setSettings(
      (current) => current && (isOn ? { ...current, useGezel: true } : withoutGezel(current)),
    );
    await (isOn ? host.connectGezel() : host.disconnectGezel()).catch((error: Error) =>
      setProblem(error.message),
    );
    await load();
  };
  const look = () => setHasFailedDownload(false);
  const reload = useCallback(async () => {
    await load();
  }, [load]);
  return {
    ...{ settings, library, download, hasFailedDownload, problem },
    ...{ change, connectGezel, reload, look },
  };
}
