import type { AppInfo, LinieHost } from '@bendyline/linie';
import { type KeyboardEvent, useId, useState } from 'react';
import { AiSettings } from './ai-settings.tsx';
import { Dialog } from './dialog.tsx';
import { ErrorMessage } from './error-message.tsx';
import { GeneralSettings } from './general-settings.tsx';
import { NetworkLog } from './network-log.tsx';
import { ScannerSettings } from './scanner-settings.tsx';
import type { SettingsControl } from './use-settings.ts';
import { WordingSettings } from './wording-settings.tsx';

const TABS = ['General', 'AI', 'Network'] as const;
export type SettingsTab = (typeof TABS)[number];

export interface SettingsDialogProps {
  host: LinieHost;
  appInfo: AppInfo;
  control: SettingsControl;
  firstTab: SettingsTab;
  /** Close the settings and open an article of the help. */
  onHelp(articleId: string): void;
  onClose(): void;
}

/** Every change counts at once, so there is nothing to save. */
export function SettingsDialog(props: SettingsDialogProps) {
  const { host, appInfo, control, firstTab, onHelp, onClose } = props;
  const [tab, setTab] = useState(firstTab);
  const id = useId();
  const { settings, problem } = control;

  const move = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    const next = (TABS.indexOf(tab) + step + TABS.length) % TABS.length;
    setTab(TABS[next] as SettingsTab);
    (event.currentTarget.parentElement?.children[next] as HTMLElement).focus();
  };

  return (
    <Dialog title="Settings" className="linie-settings" closeLabel="Done" onClose={onClose}>
      <div role="tablist" aria-label="Settings" className="linie-tabs">
        {TABS.map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`${id}-${TABS.indexOf(name)}`}
            aria-selected={name === tab}
            aria-controls={`${id}-panel`}
            tabIndex={name === tab ? 0 : -1}
            onClick={() => setTab(name)}
            onKeyDown={move}
          >
            {name}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${TABS.indexOf(tab)}`}>
        {settings && tab === 'General' && (
          <GeneralSettings
            appInfo={appInfo}
            settings={settings}
            onChange={control.change}
            onForget={async (program) => {
              await host.forgetProgram(program);
              await control.reload();
            }}
          >
            <WordingSettings settings={settings} onChange={control.change} />
            <ScannerSettings host={host} />
          </GeneralSettings>
        )}
        {settings && tab === 'AI' && (
          <AiSettings host={host} settings={settings} control={control} onHelp={onHelp} />
        )}
        {tab === 'Network' && <NetworkLog host={host} />}
      </div>
      {problem && <ErrorMessage text={problem} />}
    </Dialog>
  );
}
