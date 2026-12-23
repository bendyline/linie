import { type AppInfo, type Program, type Settings, printable } from '@bendyline/linie';
import { type ReactNode, useState } from 'react';
import { ErrorMessage } from './error-message.tsx';
import { ago } from './text.ts';

export interface GeneralSettingsProps {
  appInfo: AppInfo;
  settings: Settings;
  onChange(changes: Partial<Settings>): Promise<void>;
  /** Run a program no more, until the user allows it again from a project. */
  onForget(program: Program): Promise<void>;
  /** More settings, before the version of the app. */
  children?: ReactNode;
}

const PROGRAMS: readonly {
  program: Program;
  key: 'github' | 'git';
  what: string;
  stop: string;
}[] = [
  {
    program: 'gh',
    key: 'github',
    what: 'Linie uses gh to read the pull requests of your projects from GitHub',
    stop: 'Disconnect GitHub',
  },
  {
    program: 'git',
    key: 'git',
    what: 'Git reads the repositories that Linie cannot read itself',
    stop: 'Stop using git',
  },
];

export function GeneralSettings({
  appInfo,
  settings,
  onChange,
  onForget,
  children,
}: GeneralSettingsProps) {
  const [problem, setProblem] = useState<string | null>(null);
  const allowed = PROGRAMS.flatMap((item) => {
    const consent = settings[item.key];
    return consent ? [{ ...item, consent }] : [];
  });
  const forget = (program: Program) => {
    setProblem(null);
    onForget(program).catch((error: Error) => setProblem(error.message));
  };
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
      {allowed.length > 0 && (
        <>
          <h3>Programs you allowed</h3>
          <ul className="linie-programs">
            {allowed.map(({ program, what, stop, consent }) => (
              <li key={program}>
                <span>
                  {what}.
                  <small>
                    {printable(consent.path)}, allowed {ago(consent.since)}
                  </small>
                </span>
                <button type="button" onClick={() => forget(program)}>
                  {stop}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {problem && <ErrorMessage text={problem} />}
      {children}
      <p className="linie-quiet">
        {appInfo.name} {appInfo.version}
      </p>
    </>
  );
}
