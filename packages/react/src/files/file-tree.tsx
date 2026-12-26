import { type FileReviewStatus, type FileStatus, printable } from '@bendyline/linie';
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { amount } from '../text.ts';
import {
  type Counts,
  type Depth,
  type Row,
  type TreeNode,
  foldersAbove,
  isUnchecked,
  visibleRows,
} from './tree-model.ts';

/** Only the rows on screen are drawn, so all must have this height. */
const ROW_HEIGHT = 26;
const ROWS_AROUND = 15;

export const STATUS_NOTES: Partial<Record<FileStatus, string>> = {
  pending: 'Not checked yet',
  failed: 'Could not be checked',
  'too-large': 'Too large to check',
  binary: 'Not text, so only recorded',
  link: 'A link, which Linie does not follow',
};

export interface FileTreeProps {
  root: TreeNode;
  /** Opens every folder, to show what a search or filter found. */
  showAll: boolean;
  selected: string | null;
  onSelect(path: string): void;
}

export function FileTree({ root, showAll, selected, onSelect }: FileTreeProps) {
  /** Folders the user opened, or closed while all are shown. */
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const [active, setActive] = useState<string | null>(selected);
  const [view, setView] = useState({ top: 0, height: 800 });
  const container = useRef<HTMLDivElement>(null);
  const id = useId();

  // biome-ignore lint/correctness/useExhaustiveDependencies: opening a file must not move the tree
  useEffect(() => {
    setToggled(new Set(selected && !showAll ? foldersAbove(selected) : []));
  }, [showAll]);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      setView((current) => ({ ...current, height: element.clientHeight })),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const isOpen = (path: string) => toggled.has(path) !== showAll;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `isOpen` depends on these alone
  const rows = useMemo(() => visibleRows(root, isOpen), [root, toggled, showAll]);
  const activeIndex = rows.findIndex((row) => row.node.path === active);
  const first = Math.max(0, Math.floor(view.top / ROW_HEIGHT) - ROWS_AROUND);
  const last = Math.ceil((view.top + view.height) / ROW_HEIGHT) + ROWS_AROUND;

  const toggle = (path: string) =>
    setToggled((current) => {
      const next = new Set(current);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  const choose = ({ node }: Row) => {
    setActive(node.path);
    if (node.file) onSelect(node.path);
    else toggle(node.path);
  };
  const moveTo = (index: number) => {
    const at = Math.min(rows.length - 1, Math.max(0, index));
    const row = rows[at];
    const element = container.current;
    if (!row || !element) return;
    setActive(row.node.path);
    const top = at * ROW_HEIGHT;
    const bottom = top + ROW_HEIGHT - element.clientHeight;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (bottom > element.scrollTop) element.scrollTop = bottom;
  };
  // A file that was opened from elsewhere can be far down. Show it once, when its row is there.
  const mustShow = useRef(selected !== null);
  useEffect(() => {
    if (!mustShow.current || activeIndex === -1) return;
    mustShow.current = false;
    moveTo(activeIndex);
  });
  const press = (event: KeyboardEvent) => {
    const row = rows[activeIndex];
    const isFolder = row && !row.node.file;
    const isExpanded = isFolder && isOpen(row.node.path);
    const actions: Record<string, () => void> = {
      ArrowDown: () => moveTo(activeIndex + 1),
      ArrowUp: () => moveTo(activeIndex - 1),
      Home: () => moveTo(0),
      End: () => moveTo(rows.length - 1),
      Enter: () => row && choose(row),
      ' ': () => row && choose(row),
      ArrowRight: () => {
        if (isExpanded) moveTo(activeIndex + 1);
        else if (isFolder) toggle(row.node.path);
      },
      ArrowLeft: () => {
        if (isExpanded) return toggle(row.node.path);
        const parent = foldersAbove(row?.node.path ?? '').at(-1);
        if (parent) moveTo(rows.findIndex(({ node }) => node.path === parent));
      },
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  return (
    <div
      ref={container}
      className="linie-tree"
      role="tree"
      aria-label="Files"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a tree is interactive, and takes the keys for its rows
      tabIndex={0}
      aria-activedescendant={
        activeIndex >= first && activeIndex < last ? `${id}-${activeIndex}` : undefined
      }
      onKeyDown={press}
      onScroll={(event) => {
        const top = event.currentTarget.scrollTop;
        setView((current) => ({ ...current, top }));
      }}
    >
      <div style={{ height: rows.length * ROW_HEIGHT }}>
        {rows.slice(first, last).map((row, offset) => {
          const { node, level } = row;
          const index = first + offset;
          return (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the tree has the focus and handles the keys
            <div
              key={node.path}
              id={`${id}-${index}`}
              role="treeitem"
              tabIndex={-1}
              aria-level={level}
              aria-selected={node.path === selected}
              aria-expanded={node.file ? undefined : isOpen(node.path)}
              className={node.path === active ? 'linie-active' : undefined}
              style={{ top: index * ROW_HEIGHT, paddingLeft: `${level * 0.9 - 0.4}rem` }}
              title={printable(node.path)}
              onClick={() => choose(row)}
            >
              <span aria-hidden="true">{node.file ? '' : isOpen(node.path) ? '▾' : '▸'}</span>
              <span className="linie-name">{printable(node.name)}</span>
              <Marks node={node} />
              <Light node={node} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

const GROUPS: readonly [keyof Counts, string][] = [
  ['high', 'high or critical'],
  ['medium', 'medium'],
  ['low', 'low'],
];

/**
 * How many findings a file or folder has. The light says whether it was checked, except for a file
 * that nothing can read, which has none and says why here.
 */
function Marks({ node: { counts, file } }: { node: TreeNode }) {
  const note = file && !isUnchecked(file) && STATUS_NOTES[file.status];
  return (
    <>
      {GROUPS.filter(([group]) => counts[group] > 0).map(([group, name]) => (
        <span
          key={group}
          className={`linie-count linie-${group}`}
          title={`${counts[group].toLocaleString()} ${name}`}
        >
          {counts[group].toLocaleString()}
        </span>
      ))}
      {note && (
        <span className="linie-count" title={note}>
          –
        </span>
      )}
    </>
  );
}

/**
 * How far Linie has looked, as a light that fills up: hollow, half when the built-in checks read
 * it, and whole when a model read it too. A row without a light keeps its place, so that the
 * lights stand in one column.
 */
function Light({ node }: { node: TreeNode }) {
  const { depth } = node;
  if (!depth) return <span className="linie-light" />;
  const note = lightNote(node, depth);
  return (
    <span
      className={`linie-light linie-light-${depth}`}
      role="img"
      aria-label={note}
      title={note}
    />
  );
}

const NOT_READ_BECAUSE: Partial<Record<NonNullable<FileReviewStatus>, string>> = {
  outdated:
    'Another AI model read it, or Linie asked other questions then, so AI is to read it again',
  skipped: 'AI skipped it, as it is too long or minified',
  failed: 'AI gave no usable answer, and tries again next time',
};

export function lightNote(
  { file, unchecked, looked: { checked, read, unread } }: TreeNode,
  depth: NonNullable<Depth>,
): string {
  if (file) {
    if (depth === 'none') return STATUS_NOTES[file.status] ?? 'Not checked';
    if (depth === 'read') return 'Checked and read by AI';
    if (file.review === null) return 'Checked. AI does not read this kind of file';
    const reason = NOT_READ_BECAUSE[file.review];
    return reason ? `Checked. ${reason}` : 'Checked, not read by AI yet';
  }
  if (depth === 'none') {
    return checked === 0
      ? 'Not checked'
      : `Partly checked. ${amount(unchecked, 'file')} not checked`;
  }
  if (depth === 'read' && checked === read) return 'All checked and read by AI';
  if (depth === 'read') return `All checked. AI read all ${amount(read, 'file')} of kinds it reads`;
  if (read + unread === 0) return 'All checked. AI does not read these kinds of files';
  // A folder inside holds back a folder in which a model read everything that it could.
  if (unread === 0) {
    return `All checked. AI read all ${amount(read, 'file')} of kinds it reads, but some folders inside have none`;
  }
  return `All checked. AI read ${read.toLocaleString()} of ${amount(read + unread, 'file')}`;
}
