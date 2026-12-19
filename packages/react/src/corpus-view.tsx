import {
  type CorpusSummary,
  type Decision,
  type InvestigationStart,
  type LinieHost,
  type ScanProgress,
  type ScanResult,
  describeSource,
  printable,
  stageCounts,
} from '@bendyline/linie';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChangesTab } from './changes-tab.tsx';
import { ErrorMessage } from './error-message.tsx';
import { FilesTab } from './files/files-tab.tsx';
import { FindingsTab } from './findings-tab.tsx';
import { InvestigateFrom } from './investigate/investigate-from.ts';
import { type InvestigateRequest, InvestigateTab } from './investigate/investigate-tab.tsx';
import { Ownership } from './ownership.tsx';
import { PackagesTab } from './packages-tab.tsx';
import { ReportTab } from './report-tab.tsx';
import type { Target } from './search.tsx';
import { ago, amount, progressText } from './text.ts';
import { Wall } from './wall.tsx';

type Tab = 'Packages' | 'Findings' | 'Files' | 'Changes' | 'Report' | 'Investigate';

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
  /** The model the person chose, for the Investigate tab. */
  model: { id: string; name: string } | null;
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
  model,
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
    'Investigate',
  ];
  const [tab, setTab] = useState<Tab>(
    target.fingerprint ? 'Findings' : target.path ? 'Files' : (tabs[0] as Tab),
  );
  const [result, setResult] = useState<ScanResult | null>(null);
  const [openFile, setOpenFile] = useState(target.path ?? null);
  const [firstFinding, setFirstFinding] = useState(target.fingerprint ?? null);
  /** A conversation stays open, and its answer arriving, while other tabs are shown. */
  const [hasInvestigated, setHasInvestigated] = useState(false);
  const [request, setRequest] = useState<InvestigateRequest | null>(null);
  /** Counts changes to the result that no scan announces, such as findings from a conversation. */
  const [changes, setChanges] = useState(0);
  const choose = (name: Tab) => {
    if (name === 'Investigate') setHasInvestigated(true);
    setTab(name);
  };
  const investigate = useCallback((about: InvestigationStart, prompt: string) => {
    setRequest({ about, prompt });
    setHasInvestigated(true);
    setTab('Investigate');
  }, []);
  const showFinding = useCallback((fingerprint: string) => {
    setFirstFinding(fingerprint);
    setTab('Findings');
  }, []);
  const findingsAdded = useCallback(() => setChanges((count) => count + 1), []);
  // A scan that ends is ahead of the result until that is loaded again.
  const latest = useRef(progress?.files);
  if (progress) latest.current = progress.files;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `summary` is new after every scan and decision, `changes` after other changes
  useEffect(() => {
    let current = true;
    void attempt(async () => {
      const loaded = await host.getResult(corpus.id);
      if (!current) return;
      latest.current = undefined;
      setResult(loaded);
    });
    return () => {
      current = false;
    };
  }, [host, corpus.id, summary, changes, attempt]);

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
    <InvestigateFrom.Provider value={result ? investigate : null}>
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
      <output className="linie-status">
        {progress ? progressText(progress) : result ? standing(result) : 'Not checked yet'}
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
            onClick={() => choose(name)}
          >
            {name}
          </button>
        ))}
      </nav>

      {result?.packages && tab === 'Packages' && <PackagesTab packages={result.packages} />}
      {tab === 'Findings' && (
        <Wall progress={progress} counts={latest.current ?? (result && stageCounts(result))} />
      )}
      {result && tab === 'Findings' && (
        <FindingsTab host={host} result={result} first={firstFinding} onDecide={decide} />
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
      {result && hasInvestigated && (
        <div className="linie-fill" hidden={tab !== 'Investigate'}>
          <InvestigateTab
            host={host}
            result={result}
            request={request}
            model={model}
            scanning={progress !== null}
            attempt={attempt}
            onChooseModel={onChooseModel}
            onShowFinding={showFinding}
            onFindingsAdded={findingsAdded}
          />
        </div>
      )}
    </InvestigateFrom.Provider>
  );
}

/** What there is, and when Linie last looked at it. The labels of the wall have the rest. */
function standing({ coverage, packages, review, snapshot }: ScanResult): string {
  const files = amount(coverage.files, 'file');
  return [
    `${packages ? `${files} in ${amount(packages.length, 'package')}` : files}, last checked ${ago(snapshot.checkedAt)}`,
    ...(review
      ? [
          `A model read ${review.reviewed.toLocaleString()} of ${amount(review.eligible, 'file')} worth reading`,
        ]
      : []),
  ].join('. ');
}
