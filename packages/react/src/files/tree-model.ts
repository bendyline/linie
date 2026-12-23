import type { FileSummary, Finding } from '@bendyline/linie';

/** Findings that still need a decision, in the three groups people care about. */
export interface Counts {
  /** High and critical. */
  high: number;
  medium: number;
  /** Low, and worth knowing. */
  low: number;
}

export interface TreeNode {
  name: string;
  path: string;
  /** Null for a folder. */
  file: FileSummary | null;
  children: TreeNode[];
  /** For a folder, of everything inside it. */
  counts: Counts;
  /** Files about which nothing is known. They must not look clean. */
  unchecked: number;
  looked: Looked;
  depth: Depth;
}

/** Files that the built-in checks read, and of those, which a model read and which it could. */
export interface Looked {
  checked: number;
  read: number;
  /** Includes files that a model skipped or failed to read. */
  unread: number;
}

/**
 * How far Linie has looked, for the light beside a name: `none` while anything is unchecked,
 * `checked` by the built-in checks, and `read` once a model read every file it could. Null where
 * neither can look, as at a picture. A folder is only as far as the file furthest behind in it,
 * and never fuller than a folder inside it. A file that no model reads does not hold its folder
 * back, but a folder of nothing else is only checked.
 */
export type Depth = 'none' | 'checked' | 'read' | null;

/** From what the files inside say, before the folders inside have their say. */
function depthOf({ unchecked, looked: { checked, read, unread } }: TreeNode): Depth {
  if (unchecked > 0) return 'none';
  if (checked === 0) return null;
  return read > 0 && unread === 0 ? 'read' : 'checked';
}

/** Gives a folder and everything in it its depth, the folders inside first. */
function settle(folder: TreeNode): Depth {
  let isFolderBehind = false;
  for (const child of folder.children) {
    if (!child.file && settle(child) === 'checked') isFolderBehind = true;
  }
  const depth = depthOf(folder);
  folder.depth = depth === 'read' && isFolderBehind ? 'checked' : depth;
  return folder.depth;
}

function lookedAt({ status, review }: FileSummary): Looked {
  if (status !== 'analyzed') return { checked: 0, read: 0, unread: 0 };
  const isRead = review === 'reviewed';
  return { checked: 1, read: Number(isRead), unread: Number(review !== null && !isRead) };
}

export const FILE_FILTERS = {
  all: 'All files',
  findings: 'With findings',
  high: 'High or critical',
  unchecked: 'Not checked',
} as const;
export type FileFilter = keyof typeof FILE_FILTERS;

const NONE: Counts = { high: 0, medium: 0, low: 0 };

export function groupOf({ severity }: Pick<Finding, 'severity'>): keyof Counts {
  if (severity === 'critical' || severity === 'high') return 'high';
  return severity === 'medium' ? 'medium' : 'low';
}

export function countByPath(findings: readonly Finding[]): Map<string, Counts> {
  const counts = new Map<string, Counts>();
  for (const finding of findings) {
    if (finding.triage) continue;
    const own = counts.get(finding.path) ?? { ...NONE };
    own[groupOf(finding)] += 1;
    counts.set(finding.path, own);
  }
  return counts;
}

/** Whether the checks say nothing about a file although they should have. */
export function isUnchecked({ status }: FileSummary): boolean {
  return status === 'pending' || status === 'failed' || status === 'too-large';
}

export function filterFiles(
  files: readonly FileSummary[],
  counts: ReadonlyMap<string, Counts>,
  filter: FileFilter,
  search: string,
): FileSummary[] {
  const wanted = search.trim().toLowerCase();
  return files.filter((file) => {
    if (wanted && !file.path.toLowerCase().includes(wanted)) return false;
    if (filter === 'findings') return counts.has(file.path);
    if (filter === 'high') return (counts.get(file.path)?.high ?? 0) > 0;
    return filter === 'all' || isUnchecked(file);
  });
}

/** Folders come first, then files, each by name. */
export function buildTree(
  files: readonly FileSummary[],
  counts: ReadonlyMap<string, Counts>,
): TreeNode {
  const folder = (name: string, path: string): TreeNode => ({
    name,
    path,
    file: null,
    children: [],
    counts: { ...NONE },
    unchecked: 0,
    looked: { checked: 0, read: 0, unread: 0 },
    depth: null,
  });
  const root = folder('', '');
  const folders = new Map([['', root]]);
  for (const file of files) {
    const names = file.path.split('/');
    const node: TreeNode = {
      name: names.pop() as string,
      path: file.path,
      file,
      children: [],
      counts: counts.get(file.path) ?? NONE,
      unchecked: isUnchecked(file) ? 1 : 0,
      looked: lookedAt(file),
      depth: null,
    };
    node.depth = depthOf(node);
    let parent = root;
    add(parent, node);
    for (const part of names) {
      const path = parent.path ? `${parent.path}/${part}` : part;
      let next = folders.get(path);
      if (!next) {
        next = folder(part, path);
        folders.set(path, next);
        parent.children.push(next);
      }
      add(next, node);
      parent = next;
    }
    parent.children.push(node);
  }
  for (const { children } of folders.values()) {
    children.sort(
      (a, b) => Number(a.file !== null) - Number(b.file !== null) || (a.name < b.name ? -1 : 1),
    );
  }
  settle(root);
  return root;
}

function add(folder: TreeNode, { counts, unchecked, looked }: TreeNode): void {
  folder.counts.high += counts.high;
  folder.counts.medium += counts.medium;
  folder.counts.low += counts.low;
  folder.unchecked += unchecked;
  folder.looked.checked += looked.checked;
  folder.looked.read += looked.read;
  folder.looked.unread += looked.unread;
}

export interface Row {
  node: TreeNode;
  /** Counted from 1, as screen readers do. */
  level: number;
}

/** The rows to show, given which folders are open. */
export function visibleRows(root: TreeNode, isOpen: (path: string) => boolean): Row[] {
  const rows: Row[] = [];
  const visit = (node: TreeNode, level: number) => {
    for (const child of node.children) {
      rows.push({ node: child, level });
      if (!child.file && isOpen(child.path)) visit(child, level + 1);
    }
  };
  visit(root, 1);
  return rows;
}

/** Every folder above a path, so that it can be shown. */
export function foldersAbove(path: string): string[] {
  const names = path.split('/').slice(0, -1);
  return names.map((_, index) => names.slice(0, index + 1).join('/'));
}
