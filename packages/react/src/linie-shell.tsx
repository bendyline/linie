import type { AppInfo } from '@bendyline/linie';

export interface LinieShellProps {
  appInfo: AppInfo;
}

/** Placeholder window content until the desktop screens arrive (M3). */
export function LinieShell({ appInfo }: LinieShellProps) {
  return (
    <main className="linie-shell">
      <h1>{appInfo.name}</h1>
      <p>Version {appInfo.version}</p>
      <p>Scanning is not available in this build yet.</p>
    </main>
  );
}
