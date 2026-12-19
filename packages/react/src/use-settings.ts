import {
  type AiModel,
  type LinieHost,
  type ModelProgress,
  type Settings,
  type SettingsChanges,
  changeSettings,
} from '@bendyline/linie';
import { useCallback, useEffect, useState } from 'react';

export interface ModelDownload {
  id: string;
  progress: ModelProgress;
}

export interface SettingsControl {
  /** Null until they are loaded. */
  settings: Settings | null;
  /** The model that is being downloaded, and how far it is. */
  download: ModelDownload | null;
  /** Why the last change or download did not work. */
  problem: string | null;
  change(changes: SettingsChanges): Promise<void>;
  reload(): Promise<void>;
  /** Review files with this model, downloading it first when needed. */
  chooseModel(model: AiModel): Promise<void>;
}

/**
 * The settings, and a download that belongs to them. The app holds them for as
 * long as it is open. The download itself goes on without the window, and
 * shows up here again through its events.
 */
export function useSettings(host: LinieHost): SettingsControl {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [download, setDownload] = useState<ModelDownload | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(
    () => host.getSettings().then(setSettings, (error: Error) => setProblem(error.message)),
    [host],
  );
  useEffect(() => {
    void load();
    return host.onEvent((event) => {
      if (event.type === 'model') setDownload({ id: event.modelId, progress: event.progress });
      if (event.type !== 'model-done') return;
      setDownload(null);
      setProblem(event.error);
      void load();
    });
  }, [host, load]);

  const change = async (changes: SettingsChanges) => {
    setProblem(null);
    // Show it at once. If it cannot be saved, go back to what is.
    setSettings((current) => current && changeSettings(current, changes));
    try {
      await host.changeSettings(changes);
    } catch (error) {
      setProblem((error as Error).message);
      await load();
    }
  };
  const chooseModel = async (model: AiModel) => {
    if (model.installed) return change({ model: model.id, modelName: model.name });
    setProblem(null);
    const starting: ModelProgress = { message: 'Starting', percent: null, bytes: null };
    setDownload({ id: model.id, progress: starting });
    try {
      await host.downloadModel(model.id);
    } catch (error) {
      setDownload(null);
      setProblem((error as Error).message);
    }
  };
  return { settings, download, problem, change, reload: load, chooseModel };
}
