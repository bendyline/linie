import { type CorpusSummary, SEVERITIES, type ScanProgress, printable } from '@bendyline/linie';
import { amount, progressText } from './text.ts';

export interface SidebarProps {
  corpora: readonly CorpusSummary[];
  progress: ReadonlyMap<string, ScanProgress>;
  selectedId: string | null;
  page: string;
  onSelect(corpusId: string): void;
  onTrust(): void;
  onModels(): void;
  onAdd(): void;
}

export function Sidebar(props: SidebarProps) {
  return (
    <nav className="linie-sidebar" aria-label="What Linie checks">
      <ul>
        {props.corpora.map((summary) => {
          const { corpus } = summary;
          const running = props.progress.get(corpus.id);
          return (
            <li key={corpus.id}>
              <button
                type="button"
                aria-current={corpus.id === props.selectedId ? 'page' : undefined}
                onClick={() => props.onSelect(corpus.id)}
              >
                <strong>{printable(corpus.name)}</strong>
                <small>{running ? progressText(running) : standing(summary)}</small>
              </button>
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        aria-current={props.page === 'start' ? 'page' : undefined}
        onClick={props.onAdd}
      >
        Add
      </button>
      <button
        type="button"
        className="linie-bottom"
        aria-current={props.page === 'models' ? 'page' : undefined}
        onClick={props.onModels}
      >
        AI review
      </button>
      <button
        type="button"
        aria-current={props.page === 'trust' ? 'page' : undefined}
        onClick={props.onTrust}
      >
        What Linie can access
      </button>
    </nav>
  );
}

/** One line on how a corpus stands. It never calls unchecked files clean. */
export function standing({ files, open, unchecked }: CorpusSummary): string {
  if (files === null) return 'Not checked yet';
  const total = SEVERITIES.reduce((sum, severity) => sum + open[severity], 0);
  const worst = SEVERITIES.findLast((severity) => open[severity] > 0);
  const findings = worst
    ? `${amount(total, 'finding')}, ${open[worst].toLocaleString()} ${worst}`
    : 'No findings';
  return unchecked > 0 ? `${findings}, ${amount(unchecked, 'file')} not checked` : findings;
}
