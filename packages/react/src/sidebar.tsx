import {
  type CatalogId,
  type CorpusSummary,
  SEVERITIES,
  type ScanProgress,
  isPartOf,
  printable,
} from '@bendyline/linie';
import { Ghosts } from './ghosts.tsx';
import { amount, inFamilies, partLabel, progressText } from './text.ts';
import { StepWall } from './wall.tsx';

export interface SidebarProps {
  corpora: readonly CorpusSummary[];
  /** The list is on its way, so bars stand in for it. */
  isLoading: boolean;
  progress: ReadonlyMap<string, ScanProgress>;
  selectedId: string | null;
  onSelect(corpusId: string): void;
  openCatalog: CatalogId | null;
  /** There is a security reference, or Linie can get one. */
  hasReference: boolean;
  onCatalog(catalog: CatalogId): void;
  onSettings(): void;
  /** The model in use, or what the settings are busy with, such as a download. */
  settingsNote: string | null;
  onAdd(): void;
}

export function Sidebar(props: SidebarProps) {
  return (
    <nav className="linie-sidebar" aria-label="What Linie checks">
      {props.isLoading && <Ghosts />}
      <ul>
        {inFamilies(props.corpora).map((summary) => {
          const { corpus } = summary;
          // A part whose project is gone stands on its own.
          const isPart = props.corpora.some((other) => isPartOf(corpus, other.corpus));
          const running = props.progress.get(corpus.id);
          return (
            <li key={corpus.id} className={isPart ? 'linie-part' : undefined}>
              <button
                type="button"
                // Below its project the short name is enough to see, but not to hear.
                aria-label={isPart ? printable(corpus.name) : undefined}
                aria-current={corpus.id === props.selectedId ? 'page' : undefined}
                onClick={() => props.onSelect(corpus.id)}
              >
                <strong>{printable(isPart ? partLabel(corpus) : corpus.name)}</strong>
                <small>{running ? progressText(running) : standing(summary)}</small>
                {running && <StepWall progress={running} />}
              </button>
            </li>
          );
        })}
      </ul>
      <button type="button" aria-haspopup="dialog" onClick={props.onAdd}>
        Add…
      </button>
      <div className="linie-bottom">
        {props.hasReference && (
          <button
            type="button"
            aria-current={props.openCatalog === 'security' ? 'page' : undefined}
            onClick={() => props.onCatalog('security')}
          >
            Security reference
          </button>
        )}
        <button
          type="button"
          aria-current={props.openCatalog === 'help' ? 'page' : undefined}
          onClick={() => props.onCatalog('help')}
        >
          Help
        </button>
        <button type="button" aria-haspopup="dialog" onClick={props.onSettings}>
          Settings…
          {props.settingsNote && <small>{props.settingsNote}</small>}
        </button>
      </div>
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
