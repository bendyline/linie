import {
  type Decision,
  type FileDetails,
  type Finding,
  type LinieHost,
  type ScanResult,
  printable,
} from '@bendyline/linie';
import { Suspense, lazy, useContext, useEffect, useState } from 'react';
import { ErrorMessage } from '../error-message.tsx';
import { InvestigateFrom } from '../investigate/investigate-from.ts';
import { Split } from '../split.tsx';
import { FileFacts } from './file-facts.tsx';

// The editor is large, so it loads when the first file opens.
const CodeViewer = lazy(() => import('./code-viewer.tsx'));

const NOTES: Record<NonNullable<FileDetails['textNote']>, string> = {
  binary: 'This is not text, so there is nothing to show.',
  changed: 'This file changed or went away since it was checked. Check again to see it.',
  shortened: 'Only the first part is shown.',
  link: 'This is a link. Linie records links and never follows them.',
};

export interface FileViewProps {
  host: LinieHost;
  result: ScanResult;
  path: string;
  /** The finding to point at, if any. */
  selected: Finding | null;
  onSelect(finding: Finding): void;
  onDecide(fingerprint: string, decision: Decision | null): void;
}

/** The content of one file, next to everything known about it. */
export function FileView({ host, result, path, selected, onSelect, onDecide }: FileViewProps) {
  const [file, setFile] = useState<{ path: string; details: FileDetails | null } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const investigate = useContext(InvestigateFrom);

  useEffect(() => {
    let current = true;
    host.getFile(result.corpus.id, path).then(
      (details) => {
        if (!current) return;
        setProblem(null);
        setFile({ path, details });
      },
      (error: Error) => current && setProblem(error.message),
    );
    return () => {
      current = false;
    };
  }, [host, result, path]);

  // While the next file loads, the last one must not pass for it.
  const isLoaded = file?.path === path;
  const details = isLoaded ? file.details : null;
  const findings = result.findings.filter((finding) => finding.path === path);
  return (
    <Split name="file" initial={62}>
      <section className="linie-pane" aria-label="File content">
        <div className="linie-file-head">
          <h2 className="linie-file-name">{printable(path)}</h2>
          {investigate && (
            <button
              type="button"
              onClick={() =>
                investigate(
                  { path },
                  'What does this file do, and does anything in it look like a security problem?',
                )
              }
            >
              Investigate with AI…
            </button>
          )}
        </div>
        {problem && <ErrorMessage text={problem} />}
        {isLoaded && !details && (
          <p className="linie-quiet">
            The last check recorded no file with this name, so there is no content to show.
          </p>
        )}
        {details?.textNote && <p className="linie-quiet">{NOTES[details.textNote]}</p>}
        {details && details.text !== null && (
          <Suspense fallback={<output className="linie-quiet">Opening the file</output>}>
            <CodeViewer
              key={`${path} ${details.hash}`}
              path={path}
              text={details.text}
              findings={findings}
              selected={selected}
              onSelect={onSelect}
            />
          </Suspense>
        )}
      </section>
      <FileFacts
        path={path}
        details={details}
        findings={findings}
        assessment={result.assessment}
        selected={selected}
        onSelect={onSelect}
        onDecide={onDecide}
      />
    </Split>
  );
}
