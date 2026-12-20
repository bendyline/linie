import { type Corpus, type Dependencies, FILE_STAGES, type ScanProfile } from '@bendyline/linie';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { amount } from './text.ts';

export interface ScanChoice {
  profile: ScanProfile;
  name: string;
  text: string;
}

/** The scans that make sense for a corpus, from the quickest with a model to the longest. */
export function scanChoices(
  { source }: Corpus,
  /** What it depends on: null when it names nothing, and undefined while Linie does not know. */
  dependencies: Dependencies | null | undefined,
): ScanChoice[] {
  const isProject = source.kind === 'folder';
  const packages = FILE_STAGES.reduce((sum, stage) => sum + (dependencies?.stages[stage] ?? 0), 0);
  const named = packages > 0 ? `the ${amount(packages, 'npm package')}` : 'the npm packages';
  return [
    {
      profile: 'core',
      name: 'Core',
      text: 'Checks every file. A model reads the 40 most important ones, such as those that handle sign-in or data from outside.',
    },
    {
      profile: 'project',
      name: isProject ? 'Project' : 'All files',
      text: `Checks every file. A model reads every one in which code can do harm, the most important first.${isProject ? ' A large project can take hours.' : ''}`,
    },
    ...(isProject && (packages > 0 || dependencies === undefined)
      ? [
          {
            profile: 'full' as const,
            name: 'Full',
            text: `The same for the project, and then for ${named} it depends on. That can take days. Linie downloads them without installing any. Their names go to npm and to OSV, a public database of vulnerabilities.`,
          },
        ]
      : []),
    {
      profile: 'light',
      name: 'Checks only',
      text: isProject
        ? 'Checks every file without a model. Linie also does this by itself when something changes.'
        : 'Checks every file without a model.',
    },
  ];
}

/** What the button does before anyone chose: the project with a model, or what works without one. */
export function firstChoice(
  { settings }: Corpus,
  choices: readonly ScanChoice[],
  hasModel: boolean,
): ScanChoice {
  const wanted = settings.scan ?? (hasModel ? 'project' : 'light');
  const find = (profile: ScanProfile) => choices.find((choice) => choice.profile === profile);
  // The packages may be gone since the last full scan.
  return (find(wanted) ?? find('project')) as ScanChoice;
}

export interface ScanButtonProps {
  choices: readonly ScanChoice[];
  chosen: ScanChoice;
  /** Do again what was chosen last. */
  onScan(profile: ScanProfile): void;
  /** Do something else, and remember that. */
  onChoose(profile: ScanProfile): void;
  /** Forget what earlier scans found. Without it, the list does not offer that. */
  onDiscard?: (() => void) | undefined;
}

/**
 * Two buttons in one: scan as last time, or open the list of scans and pick another. Below them, set
 * apart, the list can also start over.
 */
export function ScanButton({ choices, chosen, onScan, onChoose, onDiscard }: ScanButtonProps) {
  const [isOpen, setIsOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const id = useId();
  const items = () => [
    ...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []),
  ];

  // biome-ignore lint/correctness/useExhaustiveDependencies: only when it opens
  useEffect(() => {
    if (isOpen) items()[choices.indexOf(chosen)]?.focus();
  }, [isOpen]);

  const press = (event: KeyboardEvent) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault();
      opener.current?.focus();
      setIsOpen(false);
      return;
    }
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const next = {
      ArrowDown: (at + 1) % all.length,
      ArrowUp: (at - 1 + all.length) % all.length,
      Home: 0,
      End: all.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    all[next]?.focus();
  };

  return (
    <div
      className="linie-split-button"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setIsOpen(false);
      }}
    >
      <button type="button" onClick={() => onScan(chosen.profile)}>
        Scan: {chosen.name}
      </button>
      <button
        ref={opener}
        type="button"
        className="linie-split-opener"
        aria-label="Choose a scan"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={isOpen ? id : undefined}
        onClick={() => setIsOpen(!isOpen)}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' || isOpen) return;
          event.preventDefault();
          setIsOpen(true);
        }}
      >
        <svg viewBox="0 0 10 6" aria-hidden="true">
          <path d="M1 1l4 4 4-4" />
        </svg>
      </button>
      {isOpen && (
        <div
          ref={menu}
          id={id}
          className="linie-menu"
          role="menu"
          tabIndex={-1}
          aria-label="Choose a scan"
          onKeyDown={press}
        >
          {choices.map((choice) => (
            <button
              key={choice.profile}
              type="button"
              role="menuitemradio"
              aria-checked={choice === chosen}
              tabIndex={-1}
              onClick={() => {
                setIsOpen(false);
                onChoose(choice.profile);
              }}
            >
              <strong>{choice.name}</strong>
              <small>{choice.text}</small>
            </button>
          ))}
          {onDiscard && (
            <>
              <hr />
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={() => {
                  setIsOpen(false);
                  onDiscard();
                }}
              >
                <strong>Discard previous scan results</strong>
                <small>
                  Linie forgets what it found and worked out, so the next scan does all of it again.
                  Your decisions about findings stay.
                </small>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
