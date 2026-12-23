import {
  type LinieHost,
  type ScannerId,
  type ScannerState,
  bytes,
  printable,
} from '@bendyline/linie';
import { useCallback, useEffect, useState } from 'react';
import { ErrorMessage } from './error-message.tsx';
import { ago } from './text.ts';

/** The scanners of others: which ones there are, and which ones check every project. */
export function ScannerSettings({ host }: { host: LinieHost }) {
  const [scanners, setScanners] = useState<readonly ScannerState[]>([]);
  const [busy, setBusy] = useState<ScannerId | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(() => host.getScanners().then(setScanners), [host]);
  useEffect(() => {
    load().catch((error: Error) => setProblem(error.message));
  }, [load]);

  const change = async (id: ScannerId, work: () => Promise<unknown>) => {
    setProblem(null);
    setBusy(id);
    try {
      await work();
      await load();
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <ScannerList
        scanners={scanners}
        busy={busy}
        onAdd={(id) => change(id, () => host.addScanner(id))}
        onRemove={(id) => change(id, () => host.removeScanner(id))}
      />
      {problem && <ErrorMessage text={problem} />}
    </>
  );
}

export interface ScannerListProps {
  scanners: readonly ScannerState[];
  /** The one that is being added or removed. */
  busy: ScannerId | null;
  onAdd(scanner: ScannerId): void;
  onRemove(scanner: ScannerId): void;
}

export function ScannerList({ scanners, busy, onAdd, onRemove }: ScannerListProps) {
  if (scanners.length === 0) return null;
  return (
    <>
      <h3>Other scanners</h3>
      <p className="linie-quiet">
        Programs of others that check your projects too. They run in a sandbox, on copies of your
        files and without the network.
      </p>
      <ul className="linie-programs">
        {scanners.map(({ id, name, version, what, downloadBytes, since, problem }) => (
          <li key={id}>
            <span>
              {name}. {what}
              <small>
                {since === null
                  ? `Version ${version}${downloadBytes === null ? '' : `, ${bytes(downloadBytes)} to download`}`
                  : `Version ${version}, added ${ago(since)}`}
              </small>
              {problem && <small>{printable(problem)}.</small>}
            </span>
            {/* One whose version Linie no longer uses has to be added again. */}
            {downloadBytes !== null && (since === null || problem) && (
              <button type="button" disabled={busy !== null} onClick={() => onAdd(id)}>
                {busy === id ? 'Working…' : `Add ${name}…`}
              </button>
            )}
            {since !== null && (
              <button type="button" disabled={busy !== null} onClick={() => onRemove(id)}>
                {busy === id && !problem ? 'Working…' : `Remove ${name}`}
              </button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
