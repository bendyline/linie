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
  });
  const root = folder('', '');
  const folders = new Map([['', root]]);
  for (const file of files) {
    const own = counts.get(file.path) ?? NONE;
    const unchecked = isUnchecked(file) ? 1 : 0;
    const names = file.path.split('/');
    const name = names.pop() as string;
    let parent = root;
    add(parent, own, unchecked);
    for (const part of names) {
      const path = parent.path ? `${parent.path}/${part}` : part;
      let next = folders.get(path);
      if (!next) {
        next = folder(part, path);
        folders.set(path, next);
        parent.children.push(next);
      }
      add(next, own, unchecked);
      parent = next;
    }
    parent.children.push({ name, path: file.path, file, children: [], counts: own, unchecked });
  }
  for (const { children } of folders.values()) {
    children.sort(
      (a, b) => Number(a.file !== null) - Number(b.file !== null) || (a.name < b.name ? -1 : 1),
    );
  }
  return root;
}

function add(folder: TreeNode, { high, medium, low }: Counts, unchecked: number): void {
  folder.counts.high += high;
  folder.counts.medium += medium;
  folder.counts.low += low;
  folder.unchecked += unchecked;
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
