import {
  type CorpusSummary,
  type Decision,
  type InvestigationStart,
  type LinieHost,
  type ScanProfile,
  type ScanProgress,
  type ScanResult,
  describeSource,
  holdsPackages,
  isComparison,
  isGitsOwn,
  printable,
  stageCounts,
} from '@bendyline/linie';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChangesTab } from './changes-tab.tsx';
import { DependenciesTab } from './dependencies-tab.tsx';
import { ErrorMessage } from './error-message.tsx';
import { FilesTab } from './files/files-tab.tsx';
import { FindingCommit } from './finding-commit.ts';
import { FindingsTab } from './findings-tab.tsx';
import { Ghosts } from './ghosts.tsx';
import { GitTab } from './git-tab.tsx';
import { InvestigateFrom } from './investigate/investigate-from.ts';
import { type InvestigateRequest, InvestigateTab } from './investigate/investigate-tab.tsx';
import { Ownership } from './ownership.tsx';
import { PackagesTab } from './packages-tab.tsx';
import { ReportTab } from './report-tab.tsx';
import { ScanButton, firstChoice, scanChoices } from './scan-button.tsx';
import type { Target } from './search.tsx';
import { amount, progressText } from './text.ts';
import { Ground, Wall, WallOutline } from './wall.tsx';
import { WordingTab } from './wording-tab.tsx';

type Tab =
  | 'Packages'
  | 'Findings'
  | 'Wording'
  | 'Dependencies'
  | 'Git'
  | 'Files'
  | 'Changes'
  | 'Report'
  | 'Investigate';

export interface CorpusViewProps {
  host: LinieHost;
  summary: CorpusSummary;
  /** What to open first. A new one needs a new `key`. */
  target: Target;
  progress: ScanProgress | null;
  /** The same for what this project depends on, when Linie checks only that. */
  partProgress: ScanProgress | null;
  /** The comparisons of the project's repository that Linie keeps. */
  comparisons: readonly CorpusSummary[];
  /** The user has let Linie use `gh`. */
  isGitHubConnected: boolean;
  /** Why the last check failed, if it did. */
  failure: string | null;
  /** Run something that may fail, and show the problem if it does. */
  attempt(work: () => Promise<unknown>): Promise<void>;
  hasModel: boolean;
  /** The model the person chose, for the Investigate tab. */
  model: { id: string; name: string } | null;
  /** Nothing can be reviewed without a model, so let the user pick one. */
  onChooseModel(): void;
  onOpen(target: Target): void;
  /** Open a part that was just made, once the list of everything has it. */
  onAdded(corpusId: string): Promise<void>;
  /** The settings changed somewhere else than in the settings, such as a program the user allowed. */
  onSettingsChanged(): Promise<void>;
  onRemoved(): void;
}

export function CorpusView({
  host,
  summary,
  target,
  progress,
  partProgress,
  comparisons,
  isGitHubConnected,
  failure,
  attempt,
  hasModel,
  model,
  onChooseModel,
  onOpen,
  onAdded,
  onSettingsChanged,
  onRemoved,
}: CorpusViewProps) {
  const withModel = (work: () => Promise<unknown>) => (hasModel ? attempt(work) : onChooseModel());
  const { corpus } = summary;
  const isNpm = holdsPackages(corpus.source);
  /** Null until it is there, and as long as there was no check. */
  const [result, setResult] = useState<ScanResult | null>(null);
  const [isUnreadable, setIsUnreadable] = useState(false);
  const tabs: Tab[] = [
    ...(isNpm ? ['Packages' as const] : []),
    'Findings',
    // Others wrote the packages.
    ...(isNpm ? [] : ['Wording' as const]),
    ...(result?.dependencies ? ['Dependencies' as const] : []),
    ...(result?.git ? ['Git' as const] : []),
    'Files',
    'Changes',
    'Report',
    'Investigate',
  ];
  const [tab, setTab] = useState<Tab>(
    target.fingerprint ? 'Findings' : target.path ? 'Files' : (tabs[0] as Tab),
  );
  const [openFile, setOpenFile] = useState(target.path ?? null);
  const [firstFinding, setFirstFinding] = useState(target.fingerprint ?? null);
  /** A conversation stays open, and its answer arriving, while other tabs are shown. */
  const [hasInvestigated, setHasInvestigated] = useState(false);
  const [request, setRequest] = useState<InvestigateRequest | null>(null);
  /** Counts changes to the result that no scan announces, such as findings from a conversation. */
  const [changes, setChanges] = useState(0);
  const showTab = (name: Tab) => {
    if (name === 'Investigate') setHasInvestigated(true);
    setTab(name);
  };
  const investigate = useCallback((about: InvestigationStart, prompt: string) => {
    setRequest({ about, prompt });
    setHasInvestigated(true);
    setTab('Investigate');
  }, []);
  const { source } = corpus;
  const investigateFrom = useCallback(
    (path: string) => (isGitsOwn(source, path) ? null : investigate),
    [source, investigate],
  );
  const showFinding = useCallback((fingerprint: string) => {
    setFirstFinding(fingerprint);
    setTab('Findings');
  }, []);
  const findingsAdded = useCallback(() => setChanges((count) => count + 1), []);
  const isCompared = isComparison(corpus.source);
  const findCommit = useCallback(
    (fingerprint: string) => host.getFindingCommit(corpus.id, fingerprint),
    [host, corpus.id],
  );
  // What goes on now: a scan of the project, which can also be busy with what it depends on, and a
  // check of what it depends on that runs on its own.
  const doing = [
    progress,
    progress?.part ? null : partProgress && { ...partProgress, part: 'dependencies' as const },
  ].filter((step) => step !== null);
  const forFiles = doing.find(({ part }) => !part) ?? null;
  const forPackages = doing.find(({ part }) => part) ?? null;
  // A scan that ends is ahead of the result until that is loaded again.
  const latest = useRef<Pick<ScanProgress, 'files' | 'packages'>>({});
  if (forFiles) latest.current.files = forFiles.files;
  if (forPackages) latest.current.packages = forPackages.packages;
  const counts = latest.current.files ?? (result && stageCounts(result));
  const packages = latest.current.packages ?? result?.dependencies?.stages ?? null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `summary` is new after every scan and decision, `changes` after other changes
  useEffect(() => {
    let current = true;
    setIsUnreadable(false);
    void attempt(async () => {
      try {
        const loaded = await host.getResult(corpus.id);
        if (!current) return;
        latest.current = {};
        setResult(loaded);
      } catch (problem) {
        if (current) setIsUnreadable(true);
        throw problem;
      }
    });
    return () => {
      current = false;
    };
  }, [host, corpus.id, summary, changes, attempt]);

  // The result takes a moment to load, but the list of everything knows whether there was a check.
  const isUnchecked = summary.files === null;
  const isLoading = !result && !isUnchecked && !isUnreadable;
  const status = result ? warnings(result) : isUnchecked && doing.length === 0 && 'Not checked yet';
  const choices = scanChoices(corpus, result ? result.dependencies : undefined);
  const scan = (profile: ScanProfile) => {
    const start = () => host.startScan(corpus.id, profile);
    return profile === 'light' ? attempt(start) : withModel(start);
  };
  /** Remember it first: a choice also counts when it only leads to getting a model. */
  const choose = async (profile: ScanProfile) => {
    await attempt(() => host.rememberScan(corpus.id, profile));
    await scan(profile);
  };
  const discard = () =>
    attempt(async () => {
      const question = `Discard what earlier scans found in ${printable(corpus.name)}? Its files count as not checked until you scan again. Your decisions about findings, and what conversations found, stay. Other projects with the same files lose those results too.`;
      if (!window.confirm(question)) return;
      await host.discardResults(corpus.id);
    });
  const decide = (fingerprint: string, decision: Decision | null) =>
    attempt(() => host.decideFinding(corpus.id, fingerprint, decision));
  const forget = (fingerprint: string) => attempt(() => host.forgetAnswer(corpus.id, fingerprint));
  const remove = () =>
    attempt(async () => {
      const question = `Forget ${printable(corpus.name)} and its history? Nothing outside Linie is touched.`;
      if (!window.confirm(question)) return;
      await host.removeCorpus(corpus.id);
      onRemoved();
    });

  return (
    <InvestigateFrom.Provider value={investigateFrom}>
      <FindingCommit.Provider value={isCompared ? findCommit : null}>
        <header className="linie-header">
          <div>
            <h1>{printable(corpus.name)}</h1>
            <p>{printable(describeSource(corpus.source))}</p>
          </div>
          <div className="linie-doing">
            {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for parts of a form */}
            <div className="linie-actions" role="group" aria-label="Actions">
              {progress ? (
                <button type="button" onClick={() => attempt(() => host.stopScan(corpus.id))}>
                  Stop
                </button>
              ) : (
                <>
                  <ScanButton
                    choices={choices}
                    chosen={firstChoice(corpus, choices, hasModel)}
                    onScan={scan}
                    onChoose={choose}
                    onDiscard={result ? discard : undefined}
                  />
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
            </div>
            {/* What goes on now, in words, below the button that stops it. */}
            <output className="linie-now">
              {doing.map((step) => (
                <span key={step.part ?? 'project'}>{progressText(step)}</span>
              ))}
            </output>
          </div>
        </header>

        {failure && <ErrorMessage text={failure} />}
        {result?.askedForHidden === false && (
          <Ownership host={host} corpusId={corpus.id} attempt={attempt} />
        )}

        <nav className="linie-tabs" aria-label="Views">
          {tabs.map((name) => (
            <button
              key={name}
              type="button"
              aria-current={name === tab ? 'page' : undefined}
              onClick={() => showTab(name)}
            >
              {name}
            </button>
          ))}
        </nav>

        {/* Until the first check is done, this is all there is to see on any tab. */}
        {(tab === 'Findings' || isUnchecked) && (
          <>
            <Wall
              progress={forFiles}
              packagesProgress={forPackages}
              counts={counts}
              packages={packages}
            />
            {status && <output className="linie-status">{status}</output>}
          </>
        )}
        {isLoading && (
          <div className="linie-loading">
            {tab === 'Findings' && !counts && !forFiles && (
              <WallOutline files={summary.files ?? 0} />
            )}
            <output className="linie-wall-labels">Loading…</output>
            <Ghosts />
          </div>
        )}
        {result?.packages && tab === 'Packages' && <PackagesTab packages={result.packages} />}
        {result && tab === 'Findings' && (
          <FindingsTab
            host={host}
            result={result}
            first={firstFinding}
            onForget={forget}
            onDecide={decide}
          />
        )}
        {result && tab === 'Wording' && (
          <WordingTab
            host={host}
            result={result}
            attempt={attempt}
            onOpenFile={(path) => {
              setOpenFile(path);
              setTab('Files');
            }}
          />
        )}
        {result?.dependencies && tab === 'Dependencies' && (
          <>
            {/* Before the first check, the whole wall above stands on them already. */}
            {!isUnchecked && <Ground progress={forPackages} packages={packages} />}
            <DependenciesTab
              dependencies={result.dependencies}
              isBusy={doing.length > 0}
              onCheck={() => attempt(() => host.checkDependencies(corpus.id))}
              onOpen={(corpusId) => onOpen({ corpusId })}
            />
          </>
        )}
        {result?.git && tab === 'Git' && (
          <GitTab
            host={host}
            corpus={corpus}
            git={result.git}
            parts={comparisons}
            isConnected={isGitHubConnected}
            attempt={attempt}
            onOpen={(corpusId) => onOpen({ corpusId })}
            onAdded={onAdded}
            onChanged={findingsAdded}
            onSettingsChanged={onSettingsChanged}
          />
        )}
        {result && tab === 'Files' && (
          <FilesTab
            host={host}
            result={result}
            path={openFile}
            onOpen={setOpenFile}
            onForget={forget}
            onDecide={decide}
            attempt={attempt}
          />
        )}
        {result && tab === 'Changes' && (
          <ChangesTab host={host} result={result} attempt={attempt} />
        )}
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
      </FindingCommit.Provider>
    </InvestigateFrom.Provider>
  );
}

/** What needs attention, but shows in neither the wall nor the list of findings. Often nothing. */
export function warnings({
  coverage,
  scanners,
  dependencies,
}: Pick<ScanResult, 'coverage' | 'scanners' | 'dependencies'>): string {
  const serious = (dependencies?.packages ?? []).filter(
    ({ verdict }) => verdict === 'danger' || verdict === 'attention',
  ).length;
  return [
    // Without files there is no wall either.
    ...(coverage.files === 0 ? ['There are no files to check'] : []),
    ...scanners.flatMap(({ name, files, checked, skipped, problem }) => {
      const open = files - checked - skipped;
      return [
        ...(open > 0
          ? [`${name} has not checked ${amount(open, 'file')}${problem ? `: ${problem}` : ' yet'}`]
          : []),
        ...(skipped > 0 ? [`${name} could not read ${amount(skipped, 'file')} to the end`] : []),
      ];
    }),
    // The list of findings below has only the project's own.
    ...(serious > 0
      ? [
          `${amount(serious, 'package')} that it depends on ${serious === 1 ? 'needs' : 'need'} attention`,
        ]
      : []),
  ].join('. ');
}
