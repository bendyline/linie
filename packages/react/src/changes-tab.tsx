import {
  type FileChange,
  type Finding,
  type LinieHost,
  type ScanResult,
  locationOf,
  printable,
} from '@bendyline/linie';
import { useEffect, useState } from 'react';
import { SeverityMark } from './finding-detail.tsx';
import { amount } from './text.ts';

const MAX_FILES = 500;

export interface ChangesTabProps {
  host: LinieHost;
  result: ScanResult;
  attempt(work: () => Promise<unknown>): Promise<void>;
}

/** What is different from the snapshot before: findings first, then files. */
export function ChangesTab({ host, result, attempt }: ChangesTabProps) {
  const [files, setFiles] = useState<FileChange[]>([]);
  const { corpus, snapshot, changes, findings } = result;

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new snapshot has other changes
  useEffect(() => {
    void attempt(async () => setFiles(await host.getFileChanges(corpus.id)));
  }, [host, corpus.id, snapshot.id, attempt]);

  if (!changes) return <p>This is the first time Linie checked this folder.</p>;
  const added = findings.filter(
    (finding) => changes.added.includes(finding.fingerprint) && !finding.triage,
  );
  return (
    <section className="linie-changes" aria-label="Changes">
      <h2>New findings</h2>
      <FindingList findings={added} none="None in the code that changed." />
      <h2>Findings that are gone</h2>
      <FindingList findings={changes.resolved} none="None." />
      {changes.unsettled.length > 0 && (
        <>
          <h2>Findings to look at again</h2>
          <p className="linie-quiet">
            The code changed, and what found these has not looked since. So they may be fixed or
            not. For most of them, a model has to read the file again in a scan.
          </p>
          <FindingList findings={changes.unsettled} none="" />
        </>
      )}
      <h2>{amount(files.length, 'changed file')}</h2>
      <ul className="linie-files">
        {files.slice(0, MAX_FILES).map((change) => (
          <li key={change.path}>
            <span>{change.type}</span>{' '}
            {change.type === 'renamed' && `${printable(change.previousPath)} → `}
            {printable(change.path)}
          </li>
        ))}
      </ul>
      {files.length > MAX_FILES && (
        <p>{amount(files.length - MAX_FILES, 'more file')} not shown here.</p>
      )}
    </section>
  );
}

function FindingList({ findings, none }: { findings: readonly Finding[]; none: string }) {
  if (findings.length === 0) return <p>{none}</p>;
  return (
    <ul>
      {findings.map((finding) => (
        <li key={finding.fingerprint}>
          <SeverityMark severity={finding.severity} /> {printable(finding.title)}{' '}
          <code>{printable(locationOf(finding))}</code>
        </li>
      ))}
    </ul>
  );
}
