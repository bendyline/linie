import type { AppInfo, Settings } from '@bendyline/linie';

export interface GeneralSettingsProps {
  appInfo: AppInfo;
  settings: Settings;
  onChange(changes: Partial<Settings>): Promise<void>;
}

export function GeneralSettings({ appInfo, settings, onChange }: GeneralSettingsProps) {
  return (
    <>
      <label className="linie-setting">
        <input
          type="checkbox"
          checked={settings.recheckDaily}
          onChange={(event) => onChange({ recheckDaily: event.target.checked })}
        />
        <span>
          Check npm packages and websites again every day
          <small>
            New vulnerabilities and changes appear there without a sign. This uses the network. It
            makes no difference for folders.
          </small>
        </span>
      </label>
      <p className="linie-quiet">
        {appInfo.name} {appInfo.version}
      </p>
    </>
  );
}
