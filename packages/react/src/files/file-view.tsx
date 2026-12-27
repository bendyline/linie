import type { Decision, Finding, LinieHost, ScanResult } from '@bendyline/linie';
import { useContext } from 'react';
import { InvestigateFrom } from '../investigate/investigate-from.ts';
import { Split } from '../split.tsx';
import { FileContent, useFile } from './file-content.tsx';
import { FileFacts } from './file-facts.tsx';

export interface FileViewProps {
  host: LinieHost;
  result: ScanResult;
  path: string;
  /** The finding to point at, if any. */
  selected: Finding | null;
  onSelect(finding: Finding): void;
  onForget(fingerprint: string): void;
  onDecide(fingerprint: string, decision: Decision | null): void;
}

/** The content of one file, next to everything known about it. */
export function FileView({
  host,
  result,
  path,
  selected,
  onSelect,
  onForget,
  onDecide,
}: FileViewProps) {
  const file = useFile(host, result.corpus.id, path, result);
  const investigate = useContext(InvestigateFrom)(path);
  const findings = result.findings.filter((finding) => finding.path === path);
  return (
    <Split name="file" initial={62}>
      <FileContent
        path={path}
        file={file}
        marks={findings}
        selected={selected}
        onSelect={(mark) => onSelect(mark as Finding)}
      >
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
      </FileContent>
      <FileFacts
        path={path}
        details={file.details}
        findings={findings}
        assessment={result.assessment}
        answers={result.answers}
        onForget={onForget}
        selected={selected}
        onSelect={onSelect}
        onDecide={onDecide}
      />
    </Split>
  );
}
