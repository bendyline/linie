import {
  type AppInfo,
  type CatalogId,
  type Corpus,
  type CorpusSummary,
  type LinieHost,
  type ScanProgress,
  belongsTo,
  isComparison,
  isPartOf,
  modelLabel,
} from '@bendyline/linie';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AddDialog } from './add-dialog.tsx';
import { busyAfter } from './busy.ts';
import { CatalogPage } from './catalog-page.tsx';
import { CorpusView } from './corpus-view.tsx';
import { ErrorMessage } from './error-message.tsx';
import { Home, HomeOutline } from './home.tsx';
import { transferLabel } from './progress-bar.tsx';
import { ReferencePage } from './reference-page.tsx';
import type { Target } from './search.tsx';
import { SettingsDialog, type SettingsTab } from './settings-dialog.tsx';
import { Sidebar } from './sidebar.tsx';
import { TitleBar } from './title-bar.tsx';
import { OpenReference, useReference } from './use-reference.ts';
import { useSettings } from './use-settings.ts';
import { Wordmark } from './wordmark.tsx';

export interface LinieAppProps {
  host: LinieHost;
  appInfo: AppInfo;
}

/** The whole window. It holds no data of its own: everything comes from the host. */
export function LinieApp({ host, appInfo }: LinieAppProps) {
  const [corpora, setCorpora] = useState<CorpusSummary[] | null>(null);
  const [progress, setProgress] = useState<ReadonlyMap<string, ScanProgress>>(new Map());
  /** Why the last check of a corpus failed. */
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(new Map());
  /** Where the user went, or null for the home page. Each visit starts afresh. */
  const [page, setPage] = useState<{ target: Target; visit: number } | CatalogId | null>(null);
  /** Help and reference open again where the user left them. */
  const [articleIds, setArticleIds] = useState<Record<CatalogId, string | null>>({
    help: 'welcome',
    security: null,
  });
  const visits = useRef(0);
  /** The step that each scan is at. What the one before it found is there to see by then. */
  const steps = useRef(new Map<string, string>());
  const [isAdding, setIsAdding] = useState(false);
  /** The tab that the settings opened with, or null while they are closed. */
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const control = useSettings(host);
  const reference = useReference(host);
  const [error, setError] = useState<string | null>(null);

  const attempt = useCallback(async (work: () => Promise<unknown>) => {
    try {
      setError(null);
      await work();
    } catch (problem) {
      setError((problem as Error).message);
    }
  }, []);
  /** Counts questions to the host and events, so that an answer is known to be older than an event. */
  const ticks = useRef(0);
  /** When the window last heard of each corpus. */
  const heard = useRef(new Map<string, number>());
  const reload = useCallback(
    () =>
      attempt(async () => {
        const asked = ++ticks.current;
        const loaded = await host.listCorpora();
        setCorpora(loaded);
        // The window may have missed the start of work that runs, such as when it reloaded.
        setProgress((current) => busyAfter(current, loaded, asked, heard.current));
      }),
    [attempt, host],
  );

  useEffect(() => {
    void reload();
    return host.onEvent((event) => {
      if (!('corpusId' in event)) return;
      heard.current.set(event.corpusId, ++ticks.current);
      setFailures((current) => {
        const next = new Map(current);
        next.delete(event.corpusId);
        if (event.type === 'changed' && event.error) next.set(event.corpusId, event.error);
        return next;
      });
      if (event.type === 'progress') {
        setProgress((current) => new Map(current).set(event.corpusId, event.progress));
        const { stage, part } = event.progress;
        const step = `${part} ${stage}`;
        const before = steps.current.get(event.corpusId);
        steps.current.set(event.corpusId, step);
        // A model can take days, so do not wait for the end.
        if (before !== undefined && before !== step) void reload();
      } else {
        // The end of a scan, or a change during one, such as a decision about a finding. Loading
        // again says which.
        steps.current.delete(event.corpusId);
        void reload();
      }
    });
  }, [host, reload]);

  const show = async (corpus: Corpus) => {
    setIsAdding(false);
    await reload();
    open({ corpusId: corpus.id });
  };
  const open = (target: Target) => setPage({ target, visit: ++visits.current });

  // After an error nothing is on its way.
  const isLoading = corpora === null && error === null;
  // One that was removed leads back to the home page.
  const place = typeof page === 'string' ? null : page;
  const selected = place && corpora?.find(({ corpus }) => corpus.id === place.target.corpusId);
  const part = selected && corpora?.find(({ corpus }) => belongsTo(corpus, selected.corpus));
  const comparisons =
    (selected &&
      corpora?.filter(
        ({ corpus }) => isComparison(corpus.source) && isPartOf(corpus, selected.corpus),
      )) ||
    [];
  /** A part the window has not heard of yet would lead to the home page. */
  const openAdded = async (corpusId: string) => {
    await reload();
    open({ corpusId });
  };
  const openCorpus = (corpusId: string) => {
    if (corpusId !== selected?.corpus.id) open({ corpusId });
  };
  const openArticle = (catalog: CatalogId) => (articleId: string) => {
    setArticleIds((current) => ({ ...current, [catalog]: articleId }));
    setPage(catalog);
  };
  const { download, problem, settings } = control;
  const wentWrong = (problem !== null || control.hasFailedDownload) && !settingsTab;
  const model = download
    ? transferLabel(download)
    : settings?.modelName || modelLabel(settings?.model ?? '');
  const settingsNote =
    wentWrong && !download ? 'Something went wrong' : model ? `Model: ${model}` : null;

  return (
    <div className="linie-app">
      <TitleBar
        host={host}
        isHome={!selected && typeof page !== 'string'}
        hasModel={settings?.model != null && settings.elsewhere === null}
        elsewhere={settings?.elsewhere ?? null}
        onElsewhere={() => setSettingsTab('AI')}
        onHome={() => setPage(null)}
        onOpen={open}
      />
      <Sidebar
        corpora={corpora ?? []}
        isLoading={isLoading}
        progress={progress}
        selectedId={selected?.corpus.id ?? null}
        onSelect={openCorpus}
        openCatalog={typeof page === 'string' ? page : null}
        hasReference={reference.state?.copy != null || reference.state?.canUpdate === true}
        onCatalog={setPage}
        onSettings={() => {
          setSettingsTab(download || wentWrong ? 'AI' : 'General');
          control.look();
        }}
        settingsNote={settingsNote}
        onAdd={() => setIsAdding(true)}
      />
      <main className="linie-main">
        {error && <ErrorMessage text={error} />}
        {page === 'help' ? (
          <CatalogPage
            host={host}
            catalog="help"
            name="Help"
            version={appInfo.version}
            searchLabel="Search the help"
            articleId={articleIds.help}
            onOpen={openArticle('help')}
          />
        ) : page === 'security' ? (
          <ReferencePage
            host={host}
            control={reference}
            articleId={articleIds.security}
            onOpen={openArticle('security')}
          />
        ) : place && selected ? (
          <OpenReference.Provider value={reference.state?.copy ? openArticle('security') : null}>
            <CorpusView
              key={place.visit}
              host={host}
              summary={selected}
              target={place.target}
              progress={progress.get(selected.corpus.id) ?? null}
              partProgress={(part && progress.get(part.corpus.id)) ?? null}
              comparisons={comparisons}
              isGitHubConnected={settings?.github != null}
              failure={failures.get(selected.corpus.id) ?? null}
              attempt={attempt}
              hasModel={control.settings?.model !== null}
              model={
                settings?.model
                  ? { id: settings.model, name: settings.modelName || modelLabel(settings.model) }
                  : null
              }
              onChooseModel={() => setSettingsTab('AI')}
              onOpen={open}
              onAdded={openAdded}
              onSettingsChanged={control.reload}
              onRemoved={reload}
            />
          </OpenReference.Provider>
        ) : corpora === null ? (
          isLoading && <HomeOutline />
        ) : corpora.length > 0 ? (
          <Home corpora={corpora} progress={progress} onOpen={openCorpus} />
        ) : (
          <section className="linie-start">
            <Wordmark />
            <h1>Nothing to check yet</h1>
            <p>
              Linie can check a folder, the npm packages of a project, a release file or a website.
              It looks for security problems, and never changes what it checks.
            </p>
            <button type="button" className="linie-primary" onClick={() => setIsAdding(true)}>
              Add something to check…
            </button>
          </section>
        )}
      </main>
      {isAdding && <AddDialog host={host} onAdded={show} onClose={() => setIsAdding(false)} />}
      {settingsTab && (
        <SettingsDialog
          host={host}
          appInfo={appInfo}
          control={control}
          firstTab={settingsTab}
          onHelp={(articleId) => {
            setSettingsTab(null);
            openArticle('help')(articleId);
          }}
          onClose={() => setSettingsTab(null)}
        />
      )}
    </div>
  );
}
