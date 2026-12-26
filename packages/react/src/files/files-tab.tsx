import {
  type Decision,
  type FileSummary,
  type Finding,
  type LinieHost,
  type ScanResult,
  printable,
} from '@bendyline/linie';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Split } from '../split.tsx';
import { amount } from '../text.ts';
import { FileTree } from './file-tree.tsx';
import { FileView } from './file-view.tsx';
import {
  FILE_FILTERS,
  type FileFilter,
  buildTree,
  countByPath,
  filterFiles,
} from './tree-model.ts';

export interface FilesTabProps {
  host: LinieHost;
  result: ScanResult;
  /** The open file. The page keeps it, so that it is still open when you come back. */
  path: string | null;
  onOpen(path: string): void;
  onForget(fingerprint: string): void;
  onDecide(fingerprint: string, decision: Decision | null): void;
  attempt(work: () => Promise<unknown>): Promise<void>;
}

/** Every file that was checked, and everything known about the one you pick. */
export function FilesTab({
  host,
  result,
  path,
  onOpen,
  onForget,
  onDecide,
  attempt,
}: FilesTabProps) {
  const [files, setFiles] = useState<FileSummary[] | null>(null);
  const [filter, setFilter] = useState<FileFilter>('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { corpus, findings, snapshot, coverage, review } = result;

  // A decision about a finding changes the result, but not the list, which can be long. A model
  // can read files without changing what the built-in checks covered.
  const version = JSON.stringify([snapshot.id, snapshot.checkedAt, coverage, review]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the list changes with each version
  useEffect(() => {
    void attempt(async () => setFiles(await host.getFiles(corpus.id)));
  }, [host, corpus.id, version, attempt]);

  const counts = useMemo(() => countByPath(findings), [findings]);
  // Typing stays smooth, however many files there are.
  const wanted = useDeferredValue(search);
  const shown = useMemo(
    () => filterFiles(files ?? [], counts, filter, wanted),
    [files, counts, filter, wanted],
  );
  const tree = useMemo(() => buildTree(shown, counts), [shown, counts]);
  if (!files) return <output className="linie-quiet">Loading the files</output>;

  const selected: Finding | null =
    findings.find((finding) => finding.path === path && finding.fingerprint === selectedId) ?? null;
  const leftOut = snapshot.omissions;
  return (
    <Split name="files" initial={26}>
      <section className="linie-pane" aria-label="File tree">
        <div className="linie-toolbar">
          <input
            type="search"
            aria-label="Search files"
            placeholder="Search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <select
            aria-label="Show"
            value={filter}
            onChange={(event) => setFilter(event.target.value as FileFilter)}
          >
            {Object.entries(FILE_FILTERS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <FileTree
          root={tree}
          showAll={filter !== 'all' || wanted.trim() !== ''}
          selected={path}
          onSelect={onOpen}
        />
        <p className="linie-quiet">
          {shown.length === files.length
            ? amount(files.length, 'file')
            : `${shown.length.toLocaleString()} of ${amount(files.length, 'file')}`}
          {leftOut.length > 0 && (
            <span
              title={leftOut
                .slice(0, 20)
                .map((item) => printable(item.path))
                .join('\n')}
            >
              , {leftOut.length.toLocaleString()} left out
            </span>
          )}
        </p>
      </section>
      {path === null ? (
        <p className="linie-pane linie-quiet">
          Choose a file to see what is in it and what Linie knows about it.
        </p>
      ) : (
        <FileView
          host={host}
          result={result}
          path={path}
          selected={selected}
          onSelect={(finding) => setSelectedId(finding.fingerprint)}
          onForget={onForget}
          onDecide={onDecide}
        />
      )}
    </Split>
  );
}
