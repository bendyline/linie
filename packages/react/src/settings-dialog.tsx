import type { AppInfo, LinieHost } from '@bendyline/linie';
import { type KeyboardEvent, useId, useState } from 'react';
import { AccessHelp } from './access-help.tsx';
import { AiSettings } from './ai-settings.tsx';
import { Dialog } from './dialog.tsx';
import { ErrorMessage } from './error-message.tsx';
import { GeneralSettings } from './general-settings.tsx';
import { Help } from './help.tsx';
import type { SettingsControl } from './use-settings.ts';

const TABS = ['General', 'AI', 'Help', 'What Linie can access'] as const;
export type SettingsTab = (typeof TABS)[number];

export interface SettingsDialogProps {
  host: LinieHost;
  appInfo: AppInfo;
  control: SettingsControl;
  firstTab: SettingsTab;
  onClose(): void;
}

/** Settings, and help next to them. Every change counts at once, so there is nothing to save. */
export function SettingsDialog({ host, appInfo, control, firstTab, onClose }: SettingsDialogProps) {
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
    <Dialog
      title="Settings and help"
      className="linie-settings"
      closeLabel="Done"
      onClose={onClose}
    >
      <div role="tablist" aria-label="Settings and help" className="linie-tabs">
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
          <GeneralSettings appInfo={appInfo} settings={settings} onChange={control.change} />
        )}
        {settings && tab === 'AI' && (
          <AiSettings host={host} settings={settings} control={control} />
        )}
        {tab === 'Help' && <Help />}
        {tab === 'What Linie can access' && <AccessHelp host={host} />}
      </div>
      {problem && <ErrorMessage text={problem} />}
    </Dialog>
  );
}
