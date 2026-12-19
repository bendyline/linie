import { type LinieHost, type SearchResults, printable } from '@bendyline/linie';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { SeverityMark } from './finding-detail.tsx';

/** A place in the app to go to. */
export interface Target {
  corpusId: string;
  /** A file to open, or the file of the finding. */
  path?: string;
  fingerprint?: string;
}

interface Option {
  key: string;
  target: Target;
  text: ReactNode;
  note?: string;
}

/** Long enough to type the next letter, and too short to notice. */
const PAUSE_MS = 120;

/** Finds projects, findings and files in everything that Linie checks. */
export function Search({ host, onOpen }: { host: LinieHost; onOpen(target: Target): void }) {
  const [text, setText] = useState('');
  const [results, setResults] = useState<SearchResults | null>(null);
  const [active, setActive] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const wanted = text.trim();

  useEffect(() => {
    if (!wanted) return setResults(null);
    let current = true;
    const timer = setTimeout(async () => {
      // A search that fails finds nothing. The next letter tries again.
      const found = await host.search(wanted).catch(() => null);
      if (!current) return;
      setResults(found);
      setActive(0);
    }, PAUSE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [host, wanted]);

  useEffect(() => {
    const press = (event: globalThis.KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      event.stopPropagation();
      input.current?.focus();
      input.current?.select();
    };
    // Before the file viewer, which has its own use for these keys.
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, []);

  const groups = results ? groupsOf(results) : [];
  const options = groups.flatMap((group) => group.options);
  const open = (option: Option | undefined) => {
    if (!option) return;
    setText('');
    setIsOpen(false);
    input.current?.blur();
    onOpen(option.target);
  };
  const press = (event: KeyboardEvent) => {
    const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (move && options.length > 0) {
      event.preventDefault();
      setIsOpen(true);
      setActive((active + move + options.length) % options.length);
    } else if (event.key === 'Enter') {
      open(options[active]);
    } else if (event.key === 'Escape') {
      setText('');
      input.current?.blur();
    }
  };

  const isShown = isOpen && results !== null;
  return (
    <div className="linie-search" onBlur={() => setIsOpen(false)}>
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-label="Search everything"
        aria-expanded={isShown}
        aria-controls={`${id}-list`}
        aria-activedescendant={isShown && options[active] ? `${id}-${active}` : undefined}
        aria-keyshortcuts="Control+K Meta+K"
        placeholder={`Search (${/Mac/.test(navigator.userAgent) ? '⌘K' : 'Ctrl+K'})`}
        maxLength={200}
        value={text}
        onFocus={() => setIsOpen(true)}
        onChange={(event) => {
          setText(event.target.value);
          setIsOpen(true);
        }}
        onKeyDown={press}
      />
      {isShown && (
        // Pressing the mouse here must not take the focus away, which would close the list.
        <div
          id={`${id}-list`}
          className="linie-hits"
          // biome-ignore lint/a11y/useSemanticElements: a select cannot show groups with two lines each
          role="listbox"
          tabIndex={-1}
          aria-label="Search results"
          onMouseDown={(event) => event.preventDefault()}
        >
          {options.length === 0 && <p>Nothing found</p>}
          {groups.map(({ name, total, options: hits }) => (
            <div key={name} className="linie-hit-group">
              <p>
                {name}
                {total > hits.length && ` (${hits.length} of ${total.toLocaleString()})`}
              </p>
              {hits.map((option) => {
                const index = options.indexOf(option);
                return (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: the field has the focus and handles the keys
                  <div
                    key={option.key}
                    id={`${id}-${index}`}
                    // biome-ignore lint/a11y/useSemanticElements: see the list above
                    role="option"
                    tabIndex={-1}
                    aria-selected={index === active}
                    onMouseMove={() => setActive(index)}
                    onClick={() => open(option)}
                  >
                    {option.text}
                    {option.note && <small>{option.note}</small>}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function groupsOf({ corpora, findings, files, totals }: SearchResults) {
  const groups: { name: string; total: number; options: Option[] }[] = [
    {
      name: 'Projects',
      total: totals.corpora,
      options: corpora.map(({ corpusId, name }) => ({
        key: corpusId,
        target: { corpusId },
        text: printable(name),
      })),
    },
    {
      name: 'Findings',
      total: totals.findings,
      options: findings.map(({ corpusId, name, fingerprint, title, severity, path, line }) => ({
        key: `${corpusId} ${fingerprint}`,
        target: { corpusId, path, fingerprint },
        text: (
          <>
            <SeverityMark severity={severity} /> {printable(title)}
          </>
        ),
        note: `${printable(name)}: ${printable(path)}:${line}`,
      })),
    },
    {
      name: 'Files',
      total: totals.files,
      options: files.map(({ corpusId, name, path }) => ({
        key: `${corpusId} ${path}`,
        target: { corpusId, path },
        text: printable(path.slice(path.lastIndexOf('/') + 1)),
        note: `${printable(name)}: ${printable(path)}`,
      })),
    },
  ];
  return groups.filter((group) => group.options.length > 0);
}
