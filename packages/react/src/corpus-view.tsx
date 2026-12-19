import {
  type CorpusSummary,
  type Decision,
  type LinieHost,
  type ScanProgress,
  type ScanResult,
  describeSource,
  printable,
} from '@bendyline/linie';
import { useEffect, useState } from 'react';
import { ChangesTab } from './changes-tab.tsx';
import { ErrorMessage } from './error-message.tsx';
import { FilesTab } from './files/files-tab.tsx';
import { FindingsTab } from './findings-tab.tsx';
import { Ownership } from './ownership.tsx';
import { PackagesTab } from './packages-tab.tsx';
import { ReportTab } from './report-tab.tsx';
import type { Target } from './search.tsx';
import { ago, amount, progressText } from './text.ts';
import { Wall, wallFor } from './wall.tsx';

type Tab = 'Packages' | 'Findings' | 'Files' | 'Changes' | 'Report';

export interface CorpusViewProps {
  host: LinieHost;
  summary: CorpusSummary;
  /** What to open first. A new one needs a new `key`. */
  target: Target;
  progress: ScanProgress | null;
  /** Why the last check failed, if it did. */
  failure: string | null;
  /** Run something that may fail, and show the problem if it does. */
  attempt(work: () => Promise<unknown>): Promise<void>;
  hasModel: boolean;
  /** Nothing can be reviewed without a model, so let the user pick one. */
  onChooseModel(): void;
  onRemoved(): void;
}

export function CorpusView({
  host,
  summary,
  target,
  progress,
  failure,
  attempt,
  hasModel,
  onChooseModel,
  onRemoved,
}: CorpusViewProps) {
  const withModel = (work: () => Promise<unknown>) => (hasModel ? attempt(work) : onChooseModel());
  const { corpus } = summary;
  const isNpm = corpus.source.kind.startsWith('npm-');
  const tabs: Tab[] = [
    ...(isNpm ? ['Packages' as const] : []),
    'Findings',
    'Files',
    'Changes',
    'Report',
  ];
  const [tab, setTab] = useState<Tab>(
    target.fingerprint ? 'Findings' : target.path ? 'Files' : (tabs[0] as Tab),
  );
  const [result, setResult] = useState<ScanResult | null>(null);
  const [openFile, setOpenFile] = useState(target.path ?? null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `summary` is new after every scan and decision
  useEffect(() => {
    let current = true;
    void attempt(async () => {
      const loaded = await host.getResult(corpus.id);
      if (current) setResult(loaded);
    });
    return () => {
      current = false;
    };
  }, [host, corpus.id, summary, attempt]);

  const wall = wallFor(progress, result?.coverage ?? null);
  const decide = (fingerprint: string, decision: Decision | null) =>
    attempt(() => host.decideFinding(corpus.id, fingerprint, decision));
  const remove = () =>
    attempt(async () => {
      const question = `Forget ${printable(corpus.name)} and its history? Nothing outside Linie is touched.`;
      if (!window.confirm(question)) return;
      await host.removeCorpus(corpus.id);
      onRemoved();
    });

  return (
    <>
      <header className="linie-header">
        <div>
          <h1>{printable(corpus.name)}</h1>
          <p>{printable(describeSource(corpus.source))}</p>
        </div>
        {progress ? (
          <button type="button" onClick={() => attempt(() => host.stopScan(corpus.id))}>
            Stop
          </button>
        ) : (
          <>
            <button type="button" onClick={() => attempt(() => host.startScan(corpus.id, 'light'))}>
              Check now
            </button>
            <button
              type="button"
              onClick={() => withModel(() => host.startScan(corpus.id, 'comprehensive'))}
            >
              Review with AI
            </button>
            {result && !isNpm && (
              <button type="button" onClick={() => withModel(() => host.assess(corpus.id))}>
                Assess as a whole
              </button>
            )}
          </>
        )}
        <button type="button" onClick={remove}>
          Remove
        </button>
      </header>

      {failure && <ErrorMessage text={failure} />}
      {wall && <Wall {...wall} />}
      <output className="linie-status">
        {progress ? progressText(progress) : result ? coverage(result) : 'Not checked yet'}
      </output>

      {result?.askedForHidden === false && (
        <Ownership host={host} corpusId={corpus.id} attempt={attempt} />
      )}

      <nav className="linie-tabs" aria-label="Views">
        {tabs.map((name) => (
          <button
            key={name}
            type="button"
            aria-current={name === tab ? 'page' : undefined}
            onClick={() => setTab(name)}
          >
            {name}
          </button>
        ))}
      </nav>

      {result?.packages && tab === 'Packages' && <PackagesTab packages={result.packages} />}
      {result && tab === 'Findings' && (
        <FindingsTab
          host={host}
          result={result}
          first={target.fingerprint ?? null}
          onDecide={decide}
        />
      )}
      {result && tab === 'Files' && (
        <FilesTab
          host={host}
          result={result}
          path={openFile}
          onOpen={setOpenFile}
          onDecide={decide}
          attempt={attempt}
        />
      )}
      {result && tab === 'Changes' && <ChangesTab host={host} result={result} attempt={attempt} />}
      {result && tab === 'Report' && <ReportTab host={host} result={result} attempt={attempt} />}
    </>
  );
}

/** What the last check covered. Gaps are always said out loud. */
function coverage({ coverage, packages, review, snapshot }: ScanResult): string {
  const gaps = [
    [coverage.pending, 'not checked yet'],
    [coverage.failed, 'could not be checked'],
    [coverage.tooLarge, 'too large to check'],
    [coverage.binary, 'not text, so only recorded'],
  ] as const;
  return [
    ...(packages ? [amount(packages.length, 'package')] : []),
    `Checked ${coverage.analyzed.toLocaleString()} of ${amount(coverage.files, 'file')} ${ago(snapshot.checkedAt)}`,
    ...gaps
      .filter(([files]) => files > 0)
      .map(([files, why]) => `${files.toLocaleString()} ${why}`),
    ...(review
      ? [
          `A model read ${review.reviewed.toLocaleString()} of ${amount(review.eligible, 'file')} worth reading`,
        ]
      : []),
  ].join('. ');
}
