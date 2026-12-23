import { type Finding, printable } from '@bendyline/linie';
import { loadMonacoLanguages, editor as monacoEditor } from '@bendyline/squisq-editor-react/monaco';
import { EditorProvider, RawEditor, useEditorContext } from '@bendyline/squisq-editor-react/shell';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { languageOf } from './language.ts';
import { type Counts, groupOf } from './tree-model.ts';

// Squisq hosts the editor. Everything here goes through it, so that there is
// one copy of Monaco, set up in one place.

/** The same as `--linie-page`, which Monaco cannot read. */
const BACKGROUNDS = { light: '#fbfaf7', dark: '#14191b' };
for (const scheme of ['light', 'dark'] as const) {
  const background = BACKGROUNDS[scheme];
  monacoEditor.defineTheme(`linie-${scheme}`, {
    base: scheme === 'light' ? 'vs' : 'vs-dark',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': background,
      'editorGutter.background': background,
      'editorOverviewRuler.background': background,
    },
  });
}

/**
 * Nothing in a scanned file may act: no links to click, and no help that a
 * language service builds from it. What is hidden in it must show.
 */
const OPTIONS: monacoEditor.IEditorOptions & monacoEditor.IGlobalEditorOptions = {
  links: false,
  contextmenu: false,
  hover: { enabled: false },
  quickSuggestions: false,
  wordBasedSuggestions: 'off',
  occurrencesHighlight: 'off',
  renderLineHighlight: 'none',
  renderControlCharacters: true,
  unicodeHighlight: {
    ambiguousCharacters: true,
    invisibleCharacters: true,
    nonBasicASCII: false,
    includeComments: true,
    includeStrings: true,
  },
};

const RULER_COLORS: Record<keyof Counts, string> = {
  high: '#d93025',
  medium: '#e0a800',
  low: '#8a949e',
};

/** What the viewer needs to know of a finding to mark its line. */
export type Marked = Pick<Finding, 'line' | 'evidence' | 'severity' | 'triage'>;

export interface CodeViewerProps {
  path: string;
  text: string;
  findings: readonly Marked[];
  selected: Marked | null;
  onSelect(finding: Marked): void;
}

/** The source of a file as it is, with its findings marked. A new file needs a new `key`. */
export default function CodeViewer({ path, text, ...marks }: CodeViewerProps) {
  const theme = useSyncExternalStore(watchScheme, () =>
    DARK.matches ? 'linie-dark' : 'linie-light',
  );
  // Read before the editor exists, because it takes the focus when it opens.
  const focused = useRef(document.activeElement);
  return (
    <div className="linie-code">
      {/* As plain text at first. Squisq would open Markdown as a document, and start language
          services for code. Both do more with a hostile file than show it. */}
      <EditorProvider
        initialMarkdown={withoutOddLineEnds(text)}
        fileName="file.txt"
        language="plaintext"
      >
        <RawEditor
          ariaLabel={`Content of ${printable(path)}`}
          monacoTheme={theme}
          fontSize={13}
          wordWrap="off"
          readOnly
        />
        <Behavior path={path} focused={focused.current} {...marks} />
      </EditorProvider>
    </div>
  );
}

const DARK = window.matchMedia('(prefers-color-scheme: dark)');
function watchScheme(onChange: () => void): () => void {
  DARK.addEventListener('change', onChange);
  return () => DARK.removeEventListener('change', onChange);
}

/**
 * Linie counts lines by line feeds alone. Monaco also breaks at a few other
 * characters, so a hostile file could shift every line number. Show them instead.
 */
function withoutOddLineEnds(text: string): string {
  return text.replace(/\r(?!\n)|[\u2028\u2029]/g, printable);
}

/** Adds what Linie needs to squisq's editor. It shows nothing itself. */
function Behavior({
  path,
  focused,
  findings,
  selected,
  onSelect,
}: Omit<CodeViewerProps, 'text'> & { focused: Element | null }) {
  const { monacoEditor: view } = useEditorContext();
  const latest = useRef({ findings, selected, onSelect });
  latest.current = { findings, selected, onSelect };

  useEffect(() => {
    if (!view) return;
    view.updateOptions(OPTIONS);
    if (focused instanceof HTMLElement && focused.isConnected) {
      focused.focus({ preventScroll: true });
    }
    let isOpen = true;
    const language = languageOf(path);
    // Colors only. The language services stay off.
    void loadMonacoLanguages([language]).then(() => {
      const model = isOpen && view.getModel();
      if (model) monacoEditor.setModelLanguage(model, language);
    });
    const clicks = view.onMouseDown(({ target }) => {
      const line = target.position?.lineNumber;
      const now = latest.current;
      const here = now.findings.filter((finding) => finding.line === line && !finding.triage);
      // Another click on the same line goes to the next finding there.
      const next = here[(here.findIndex((item) => item === now.selected) + 1) % here.length];
      if (next) now.onSelect(next);
    });
    return () => {
      isOpen = false;
      clicks.dispose();
    };
  }, [view, path, focused]);

  useEffect(() => {
    const model = view?.getModel();
    if (!view || !model) return;
    const marks = view.createDecorationsCollection(
      findings
        .filter((finding) => !finding.triage || finding === selected)
        .map((finding) => {
          const { evidence } = finding;
          const line = Math.min(finding.line, model.getLineCount());
          const start = model.getLineContent(line).indexOf(evidence);
          const isQuoted = evidence !== '' && start !== -1;
          const group = groupOf(finding);
          const isSelected = finding === selected;
          return {
            range: {
              startLineNumber: line,
              endLineNumber: line,
              startColumn: isQuoted ? start + 1 : 1,
              endColumn: isQuoted ? start + 1 + evidence.length : model.getLineMaxColumn(line),
            },
            options: {
              isWholeLine: true,
              className: `linie-mark linie-mark-${group} ${isSelected ? 'linie-mark-selected' : ''}`,
              linesDecorationsClassName: `linie-mark-edge linie-mark-${group}`,
              // The part that was quoted, when the line holds it word for word.
              inlineClassName:
                isSelected && isQuoted ? `linie-mark-quote linie-mark-${group}` : null,
              overviewRuler: { color: RULER_COLORS[group], position: 4 },
              zIndex: ['low', 'medium', 'high'].indexOf(group),
            },
          };
        }),
    );
    return () => marks.clear();
  }, [view, findings, selected]);

  const line = selected?.line;
  useEffect(() => {
    const lines = view?.getModel()?.getLineCount();
    if (view && lines && line) view.revealLineInCenterIfOutsideViewport(Math.min(line, lines));
  }, [view, line]);
  return null;
}
