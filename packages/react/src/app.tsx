import type { AppInfo, Corpus, CorpusSummary, LinieHost, ScanProgress } from '@bendyline/linie';
import { useCallback, useEffect, useState } from 'react';
import { AddPage } from './add-page.tsx';
import { CorpusView } from './corpus-view.tsx';
import { ErrorMessage } from './error-message.tsx';
import { ModelsPage } from './models-page.tsx';
import { Sidebar } from './sidebar.tsx';
import { TrustPage } from './trust-page.tsx';

type Page =
  | { kind: 'corpus'; corpusId: string }
  | { kind: 'models' }
  | { kind: 'trust' }
  | { kind: 'start' };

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
  const [page, setPage] = useState<Page>({ kind: 'start' });
  const [error, setError] = useState<string | null>(null);

  const attempt = useCallback(async (work: () => Promise<unknown>) => {
    try {
      setError(null);
      await work();
    } catch (problem) {
      setError((problem as Error).message);
    }
  }, []);
  const reload = useCallback(
    () => attempt(async () => setCorpora(await host.listCorpora())),
    [attempt, host],
  );

  useEffect(() => {
    void reload();
    return host.onEvent((event) => {
      if (event.type === 'model') return;
      setProgress((current) => {
        const next = new Map(current);
        if (event.type === 'progress') next.set(event.corpusId, event.progress);
        else next.delete(event.corpusId);
        return next;
      });
      setFailures((current) => {
        const next = new Map(current);
        next.delete(event.corpusId);
        if (event.type === 'changed' && event.error) next.set(event.corpusId, event.error);
        return next;
      });
      if (event.type === 'changed') void reload();
    });
  }, [host, reload]);

  const add = (choose: () => Promise<Corpus | null>) =>
    attempt(async () => {
      const corpus = await choose();
      if (!corpus) return;
      await reload();
      setPage({ kind: 'corpus', corpusId: corpus.id });
    });

  if (corpora === null) return error ? <ErrorMessage text={error} /> : null;
  const selected =
    page.kind === 'corpus' ? corpora.find(({ corpus }) => corpus.id === page.corpusId) : undefined;

  return (
    <div className="linie-app">
      <Sidebar
        corpora={corpora}
        progress={progress}
        selectedId={selected?.corpus.id ?? null}
        page={page.kind}
        onSelect={(corpusId) => setPage({ kind: 'corpus', corpusId })}
        onTrust={() => setPage({ kind: 'trust' })}
        onModels={() => setPage({ kind: 'models' })}
        onAdd={() => setPage({ kind: 'start' })}
      />
      <main className="linie-main">
        {error && <ErrorMessage text={error} />}
        {page.kind === 'trust' ? (
          <TrustPage host={host} appInfo={appInfo} attempt={attempt} />
        ) : page.kind === 'models' ? (
          <ModelsPage host={host} attempt={attempt} />
        ) : selected ? (
          <CorpusView
            key={selected.corpus.id}
            host={host}
            summary={selected}
            progress={progress.get(selected.corpus.id) ?? null}
            failure={failures.get(selected.corpus.id) ?? null}
            attempt={attempt}
            onRemoved={() => {
              setPage({ kind: 'start' });
              void reload();
            }}
          />
        ) : (
          <AddPage host={host} add={add} />
        )}
      </main>
    </div>
  );
}
