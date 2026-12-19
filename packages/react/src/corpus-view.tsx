import {
  type CorpusSummary,
  type LinieHost,
  type ScanProgress,
  type ScanResult,
  describeSource,
  printable,
} from '@bendyline/linie';
import { useEffect, useState } from 'react';
import { ChangesTab } from './changes-tab.tsx';
import { ErrorMessage } from './error-message.tsx';
import { FindingsTab } from './findings-tab.tsx';
import { Ownership } from './ownership.tsx';
import { PackagesTab } from './packages-tab.tsx';
import { ReportTab } from './report-tab.tsx';
import { ago, amount, progressText } from './text.ts';

type Tab = 'Packages' | 'Findings' | 'Changes' | 'Report';

export interface CorpusViewProps {
  host: LinieHost;
  summary: CorpusSummary;
  progress: ScanProgress | null;
  /** Why the last check failed, if it did. */
  failure: string | null;
  /** Run something that may fail, and show the problem if it does. */
  attempt(work: () => Promise<unknown>): Promise<void>;
  onRemoved(): void;
}

export function CorpusView({
  host,
  summary,
  progress,
  failure,
  attempt,
  onRemoved,
}: CorpusViewProps) {
  const { corpus } = summary;
  const isNpm = corpus.source.kind.startsWith('npm-');
  const tabs: Tab[] = [...(isNpm ? ['Packages' as const] : []), 'Findings', 'Changes', 'Report'];
  const [tab, setTab] = useState<Tab>(tabs[0] as Tab);
  const [result, setResult] = useState<ScanResult | null>(null);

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
              onClick={() => attempt(() => host.startScan(corpus.id, 'comprehensive'))}
            >
              Review with AI
            </button>
            {result && !isNpm && (
              <button type="button" onClick={() => attempt(() => host.assess(corpus.id))}>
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
          findings={result.findings}
          onDecide={(fingerprint, decision) =>
            attempt(() => host.decideFinding(corpus.id, fingerprint, decision))
          }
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
