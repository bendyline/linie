import type { AiModel, LinieHost, Settings } from '@bendyline/linie';
import { useCallback, useEffect, useState } from 'react';

const WHEN: readonly [Settings['reviewWhen'], string][] = [
  ['never', 'Only when I ask'],
  ['overnight', 'Overnight, 22:00 to 06:00, on mains power'],
  ['always', 'Whenever Linie is open, on mains power'],
];

export interface ModelsPageProps {
  host: LinieHost;
  attempt(work: () => Promise<unknown>): Promise<void>;
}

/** Choose the model that reads files, and when it may work on its own. */
export function ModelsPage({ host, attempt }: ModelsPageProps) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [models, setModels] = useState<AiModel[] | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [download, setDownload] = useState<{ id: string; text: string } | null>(null);

  const load = useCallback(
    () =>
      attempt(async () => {
        setSettings(await host.getSettings());
        setModels(await host.listModels());
      }),
    [host, attempt],
  );
  useEffect(() => {
    void load();
    return host.onEvent((event) => {
      if (event.type !== 'model') return;
      const share = event.percent === null ? '' : `: ${Math.round(event.percent)}%`;
      setDownload({ id: event.modelId, text: `${event.message}${share}` });
    });
  }, [host, load]);

  const save = (next: Settings) =>
    attempt(async () => {
      await host.saveSettings(next);
      setSettings(next);
    });
  const use = (model: AiModel) =>
    attempt(async () => {
      if (!settings) return;
      if (!model.installed) {
        setDownload({ id: model.id, text: 'Starting' });
        await host.downloadModel(model.id).finally(() => setDownload(null));
      }
      await save({ ...settings, model: model.id });
      await load();
    });

  if (!settings) return null;
  const shown = (models ?? []).filter(
    (model) => showAll || model.installed || model.recommended || model.id === settings.model,
  );
  return (
    <section className="linie-models">
      <h1>AI review</h1>
      <p>
        A model on this computer can read your files and look for problems that fixed checks miss,
        such as a missing permission check. It starts with the files that matter most, and continues
        where it stopped. Nothing leaves this computer.
      </p>

      <fieldset>
        <legend>When may it work?</legend>
        {WHEN.map(([value, label]) => (
          <label key={value}>
            <input
              type="radio"
              name="when"
              checked={settings.reviewWhen === value}
              onChange={() => save({ ...settings, reviewWhen: value })}
            />{' '}
            {label}
          </label>
        ))}
      </fieldset>

      <h2>Model</h2>
      {models === null && <output>Looking for models</output>}
      <ul>
        {shown.map((model) => (
          <li key={model.id}>
            <div>
              <strong>{model.name}</strong>
              <small>
                {[
                  model.installed ? 'Installed' : size(model.downloadBytes),
                  model.fit,
                  model.recommended && 'recommended for this computer',
                ]
                  .filter(Boolean)
                  .join(', ')}
              </small>
            </div>
            {download?.id === model.id ? (
              <output>{download.text}</output>
            ) : model.id === settings.model ? (
              <button type="button" onClick={() => save({ ...settings, model: null })}>
                Stop using
              </button>
            ) : (
              <button type="button" disabled={download !== null} onClick={() => use(model)}>
                {model.installed ? 'Use' : 'Download and use'}
              </button>
            )}
          </li>
        ))}
      </ul>
      {models !== null && !showAll && shown.length < models.length && (
        <button type="button" onClick={() => setShowAll(true)}>
          Show {(models.length - shown.length).toLocaleString()} more
        </button>
      )}
    </section>
  );
}

function size(bytes: number | null): string {
  return bytes === null ? 'Not installed' : `${(bytes / 1e9).toFixed(1)} GB download`;
}
