import {
  GezelLinkSetting,
  type KitDialogProps,
  ModelLibraryView,
} from '@bendyline/gezel-app-kit/react';
import {
  type LinieHost,
  type Settings,
  isThroughGezel,
  modelLabel,
  printable,
} from '@bendyline/linie';
import type { ReactNode } from 'react';
import { Dialog } from './dialog.tsx';
import { useGezel } from './use-gezel.ts';
import type { SettingsControl } from './use-settings.ts';

const WHEN: readonly [Settings['reviewWhen'], string][] = [
  ['never', 'Only when I ask'],
  ['overnight', 'Overnight, 22:00 to 06:00, on mains power'],
  ['always', 'Whenever Linie is open, on mains power'],
];

const LABELS = {
  empty: 'No model yet. Linie checks files without one, and finds more with one.',
  dialogIntro:
    'These models run on this computer. Larger ones find more, and take longer. A download goes on when you close this.',
  commandLineIntro:
    'If you are signed in to Claude Code or Codex, their models can read files for Linie. They are not on this computer, so the files are sent to the company. Linie asks you before it uses one.',
};

export interface AiSettingsProps {
  host: LinieHost;
  settings: Settings;
  control: SettingsControl;
  /** Open an article of the help. */
  onHelp(articleId: string): void;
}

/** Choose the model that reads files, and when it may work on its own. */
export function AiSettings({ host, settings, control, onHelp }: AiSettingsProps) {
  const { library, change } = control;
  const gezel = useGezel(host);
  const closed = whileClosed(settings);
  return (
    <div className="linie-models">
      <p>
        A model can read your files and look for problems that fixed checks miss, such as a missing
        permission check. It starts with the files that matter most, and continues where it stopped.{' '}
        {settings.elsewhere === null &&
          'Nothing leaves this computer, unless you choose a model that runs somewhere else.'}
      </p>
      {settings.elsewhere && (
        <p>
          <strong>
            The model you use is not on this computer. The files it reads are sent to{' '}
            {printable(settings.elsewhere.who)}.
          </strong>
        </p>
      )}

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

      <h3>Gezel</h3>
      <GezelLinkSetting
        appName="Linie"
        enabled={settings.useGezel}
        state={gezel}
        onChange={(isOn) => control.connectGezel(isOn)}
        onTryAgain={() => control.connectGezel(true)}
        onLearnMore={() => onHelp('connect-to-gezel')}
      />
      {closed && <p className="linie-while-closed">{closed}</p>}

      <h3>Models</h3>
      <ModelLibraryView
        library={library}
        mode="advanced"
        chosenId={settings.model}
        canStopUsing
        onChoose={(model) => change({ model: model?.id ?? null, modelName: model?.label ?? null })}
        labels={LABELS}
        renderDialog={renderDialog}
      />
    </div>
  );
}

/** That nothing reads files without Gezel, when only Gezel has the chosen model. */
export function whileClosed({ model, modelName }: Settings): string | null {
  if (model === null || !isThroughGezel(model)) return null;
  const name = printable(modelName ?? modelLabel(model));
  return `${name} runs only through Gezel. While Gezel is closed, no model reads files, and a scan that was using it stops. Linie does not change to another model by itself.`;
}

/**
 * Linie's dialogs have their own button to close them. A linked Gezel checkout brings the types
 * of a newer React, which is all the cast is for.
 */
function renderDialog({ title, onClose, initialFocusRef, children }: KitDialogProps) {
  return (
    <Dialog
      title={title}
      className="linie-add-model"
      closeLabel="Done"
      initialFocus={initialFocusRef}
      onClose={onClose}
    >
      {children as ReactNode}
    </Dialog>
  );
}
