import { type AiModel, type LinieHost, type Settings, bytes } from '@bendyline/linie';
import { useEffect, useState } from 'react';
import { ErrorMessage } from './error-message.tsx';
import { ProgressBar } from './progress-bar.tsx';
import type { SettingsControl } from './use-settings.ts';

const WHEN: readonly [Settings['reviewWhen'], string][] = [
  ['never', 'Only when I ask'],
  ['overnight', 'Overnight, 22:00 to 06:00, on mains power'],
  ['always', 'Whenever Linie is open, on mains power'],
];

export interface AiSettingsProps {
  host: LinieHost;
  settings: Settings;
  control: SettingsControl;
}

/** Choose the model that reads files, and when it may work on its own. */
export function AiSettings({ host, settings, control }: AiSettingsProps) {
  const { download, change, chooseModel } = control;
  const [models, setModels] = useState<AiModel[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const isDownloading = download !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: what is installed changes with every download
  useEffect(() => {
    let current = true;
    host.listModels().then(
      (list) => {
        if (!current) return;
        setModels(list);
        // The list also told the app what the chosen model is called.
        const chosen = list.find(({ id }) => id === settings.model);
        if (chosen && chosen.name !== settings.modelName) void control.reload();
      },
      (error: Error) => current && setProblem(error.message),
    );
    return () => {
      current = false;
    };
  }, [host, isDownloading]);

  const shown = (models ?? []).filter(
    (model) =>
      showAll ||
      model.installed ||
      model.recommended ||
      model.id === settings.model ||
      model.id === download?.id,
  );
  return (
    <div className="linie-models">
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
              onChange={() => change({ reviewWhen: value })}
            />{' '}
            {label}
          </label>
        ))}
      </fieldset>

      <h3>Model</h3>
      {problem && <ErrorMessage text={problem} />}
      {models === null && !problem && <output>Looking for models</output>}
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
              <ProgressBar progress={download.progress} label={`Download of ${model.name}`} />
            ) : model.id === settings.model ? (
              <button type="button" onClick={() => change({ model: null })}>
                Stop using
              </button>
            ) : (
              <button type="button" disabled={isDownloading} onClick={() => chooseModel(model)}>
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
    </div>
  );
}

function size(amount: number | null): string {
  return amount === null ? 'Not installed' : `${bytes(amount)} download`;
}
