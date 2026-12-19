import { type CorpusSummary, SEVERITIES, type ScanProgress, printable } from '@bendyline/linie';
import { amount, progressText } from './text.ts';
import { Wall, wallFor } from './wall.tsx';

export interface SidebarProps {
  corpora: readonly CorpusSummary[];
  progress: ReadonlyMap<string, ScanProgress>;
  selectedId: string | null;
  onSelect(corpusId: string): void;
  onSettings(): void;
  /** The model in use, or what the settings are busy with, such as a download. */
  settingsNote: string | null;
  onAdd(): void;
}

export function Sidebar(props: SidebarProps) {
  return (
    <nav className="linie-sidebar" aria-label="What Linie checks">
      <ul>
        {props.corpora.map((summary) => {
          const { corpus } = summary;
          const running = props.progress.get(corpus.id);
          const wall = running && wallFor(running, null);
          return (
            <li key={corpus.id}>
              <button
                type="button"
                aria-current={corpus.id === props.selectedId ? 'page' : undefined}
                onClick={() => props.onSelect(corpus.id)}
              >
                <strong>{printable(corpus.name)}</strong>
                <small>{running ? progressText(running) : standing(summary)}</small>
                {wall && <Wall {...wall} small />}
              </button>
            </li>
          );
        })}
      </ul>
      <button type="button" aria-haspopup="dialog" onClick={props.onAdd}>
        Add…
      </button>
      <button
        type="button"
        className="linie-bottom"
        aria-haspopup="dialog"
        onClick={props.onSettings}
      >
        Settings and help…
        {props.settingsNote && <small>{props.settingsNote}</small>}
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
