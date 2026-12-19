import {
  type CorpusSummary,
  SEVERITIES,
  type ScanProgress,
  describeSource,
  printable,
} from '@bendyline/linie';
import { standing } from './sidebar.tsx';
import { ago, amount, progressText } from './text.ts';
import { Wall, wallFor } from './wall.tsx';

export interface HomeProps {
  corpora: readonly CorpusSummary[];
  progress: ReadonlyMap<string, ScanProgress>;
  onOpen(corpusId: string): void;
}

/** How everything stands, with what needs attention first. */
export function Home({ corpora, progress, onOpen }: HomeProps) {
  const total = corpora.reduce((sum, summary) => sum + openIn(summary), 0);
  return (
    <section className="linie-home" aria-label="Home">
      <h1>{total > 0 ? amount(total, 'open finding') : 'No open findings'}</h1>
      <p className="linie-quiet">
        {total > 0
          ? 'In the source code of everything Linie checks, the most serious first.'
          : "Linie's checks look for known patterns, so this is not a guarantee."}
      </p>
      <ul>
        {worstFirst(corpora).map((summary) => {
          const { corpus, checkedAt } = summary;
          const running = progress.get(corpus.id);
          const wall = running && wallFor(running, null);
          return (
            <li key={corpus.id}>
              <button type="button" onClick={() => onOpen(corpus.id)}>
                <span>
                  <strong>{printable(corpus.name)}</strong>
                  <small>{printable(describeSource(corpus.source))}</small>
                </span>
                <span>
                  {running ? progressText(running) : standing(summary)}
                  {!running && checkedAt !== null && <small>Checked {ago(checkedAt)}</small>}
                </span>
                {wall && <Wall {...wall} small />}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function openIn({ open }: CorpusSummary): number {
  return SEVERITIES.reduce((sum, severity) => sum + open[severity], 0);
}

/** By the number of critical findings, then of high ones, and so on. */
export function worstFirst(corpora: readonly CorpusSummary[]): CorpusSummary[] {
  return corpora.toSorted((a, b) => {
    const worst = SEVERITIES.findLast((severity) => a.open[severity] !== b.open[severity]);
    return worst ? b.open[worst] - a.open[worst] : 0;
  });
}
