import { type FileDetails, type LinieHost, printable } from '@bendyline/linie';
import { type ReactNode, Suspense, lazy, useEffect, useState } from 'react';
import { ErrorMessage } from '../error-message.tsx';
import type { Marked } from './code-viewer.tsx';

// The editor is large, so it loads when the first file opens.
const CodeViewer = lazy(() => import('./code-viewer.tsx'));

const NOTES: Record<NonNullable<FileDetails['textNote']>, string> = {
  binary: 'This is not text, so there is nothing to show.',
  changed: 'This file changed or went away since it was checked. Check again to see it.',
  shortened: 'Only the first part is shown.',
  document: 'This is the text that Linie read from the document, part by part.',
  link: 'This is a link. Linie records links and never follows them.',
};

export interface LoadedFile {
  /** While the next file loads, the last one must not pass for it. */
  isLoaded: boolean;
  /** Null when the last check recorded no such file. */
  details: FileDetails | null;
  problem: string | null;
}

/** One file of a corpus. A new `version` loads it again. */
export function useFile(
  host: LinieHost,
  corpusId: string,
  path: string,
  version: unknown,
): LoadedFile {
  const [file, setFile] = useState<{ path: string; details: FileDetails | null } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the file may differ in each version
  useEffect(() => {
    let current = true;
    host.getFile(corpusId, path).then(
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
  }, [host, corpusId, path, version]);

  const isLoaded = file?.path === path;
  return { isLoaded, details: isLoaded ? file.details : null, problem };
}

export interface FileContentProps {
  path: string;
  file: LoadedFile;
  marks: readonly Marked[];
  selected: Marked | null;
  onSelect(mark: Marked): void;
  /** Buttons beside the name of the file. */
  children?: ReactNode;
}

/** The content of one file, with some of its lines marked. */
export function FileContent({
  path,
  file: { isLoaded, details, problem },
  marks,
  selected,
  onSelect,
  children,
}: FileContentProps) {
  return (
    <section className="linie-pane" aria-label="File content">
      <div className="linie-file-head">
        <h2 className="linie-file-name">{printable(path)}</h2>
        {children}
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
            findings={marks}
            selected={selected}
            onSelect={onSelect}
          />
        </Suspense>
      )}
    </section>
  );
}
