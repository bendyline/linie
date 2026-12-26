import type { FileSummary, Finding, Severity } from '@bendyline/linie';
import { describe, expect, it } from 'vitest';
import { lightNote } from './file-tree.tsx';
import { languageOf } from './language.ts';
import {
  type TreeNode,
  buildTree,
  countByPath,
  filterFiles,
  foldersAbove,
  visibleRows,
} from './tree-model.ts';

const file = (
  path: string,
  status: FileSummary['status'] = 'analyzed',
  review: FileSummary['review'] = null,
): FileSummary => ({ path, status, review });

const nodeAt = (node: TreeNode, path: string): TreeNode => {
  if (node.path === path) return node;
  const child = node.children.find(
    (other) => other.path === path || path.startsWith(`${other.path}/`),
  );
  if (!child) throw new Error(`No ${path}`);
  return nodeAt(child, path);
};
const finding = (path: string, severity: Severity, isDismissed = false) =>
  ({ path, severity, triage: isDismissed ? {} : null }) as Finding;

const files = [
  file('readme.md'),
  file('src/b.ts'),
  file('src/a.ts'),
  file('src/api/login.ts'),
  file('data/big.json', 'too-large'),
  file('logo.png', 'binary'),
];
const counts = countByPath([
  finding('src/api/login.ts', 'critical'),
  finding('src/api/login.ts', 'high'),
  finding('src/api/login.ts', 'info'),
  finding('src/a.ts', 'medium'),
  finding('src/b.ts', 'high', true),
]);

describe('the file tree', () => {
  it('adds up what is inside each folder', () => {
    const tree = buildTree(files, counts);
    expect(tree.counts).toEqual({ high: 2, medium: 1, low: 1 });
    const source = tree.children.find((node) => node.name === 'src');
    expect(source?.counts).toEqual({ high: 2, medium: 1, low: 1 });
    expect(source?.children.map((node) => node.name)).toEqual(['api', 'a.ts', 'b.ts']);
    // A folder with a file that was not checked must not look clean.
    expect(tree.children.find((node) => node.name === 'data')?.unchecked).toBe(1);
  });

  it('shows folders first, and only what is open', () => {
    const tree = buildTree(files, counts);
    const rows = (open: string[]) =>
      visibleRows(tree, (path) => open.includes(path)).map(
        ({ node, level }) => `${level} ${node.path}`,
      );
    expect(rows([])).toEqual(['1 data', '1 src', '1 logo.png', '1 readme.md']);
    expect(rows(['src', 'src/api'])).toEqual([
      '1 data',
      '1 src',
      '2 src/api',
      '3 src/api/login.ts',
      '2 src/a.ts',
      '2 src/b.ts',
      '1 logo.png',
      '1 readme.md',
    ]);
    expect(foldersAbove('src/api/login.ts')).toEqual(['src', 'src/api']);
    expect(foldersAbove('readme.md')).toEqual([]);
  });

  it('filters by findings, by what is missing, and by name', () => {
    const paths = (filter: Parameters<typeof filterFiles>[2], search: string) =>
      filterFiles(files, counts, filter, search).map(({ path }) => path);
    expect(paths('findings', '')).toEqual(['src/a.ts', 'src/api/login.ts']);
    expect(paths('high', '')).toEqual(['src/api/login.ts']);
    expect(paths('unchecked', '')).toEqual(['data/big.json']);
    expect(paths('all', ' API/ ')).toEqual(['src/api/login.ts']);
    expect(paths('high', 'readme')).toEqual([]);
  });

  it('lights up as far as Linie looked, and a folder only as far as its file furthest behind', () => {
    const tree = buildTree(
      [
        file('src/a.ts', 'analyzed', 'reviewed'),
        file('src/b.ts', 'analyzed', 'reviewed'),
        file('src/readme.md'),
        file('src/logo.png', 'binary'),
        file('docs/guide.md'),
        file('lib/a.js', 'analyzed', 'reviewed'),
        file('lib/b.min.js', 'analyzed', 'skipped'),
        file('lib/c.js', 'analyzed', 'unread'),
        file('new/c.ts', 'pending', 'unread'),
        file('new/d.ts', 'analyzed', 'reviewed'),
        file('art/logo.png', 'binary'),
        file('old/d.js', 'analyzed', 'outdated'),
        file('ops/deploy.sh', 'analyzed', 'reviewed'),
        file('ops/notes/servers.txt'),
        file('ops/logs/last.txt'),
      ],
      new Map(),
    );
    const light = (path: string) => {
      const node = nodeAt(tree, path);
      return node.depth && `${node.depth}: ${lightNote(node, node.depth)}`;
    };
    expect(light('src/a.ts')).toBe('read: Checked and read by AI');
    expect(light('src/readme.md')).toBe('checked: Checked. AI does not read this kind of file');
    expect(light('src/logo.png')).toBeNull();
    // Pictures, and files that no model reads, do not hold a folder back.
    expect(light('src')).toBe('read: All checked. AI read all 2 files of kinds it reads');
    expect(light('docs')).toBe('checked: All checked. AI does not read these kinds of files');
    // A file that a model skipped was not read.
    expect(light('lib/b.min.js')).toBe(
      'checked: Checked. AI skipped it, as it is too long or minified',
    );
    expect(light('lib/c.js')).toBe('checked: Checked, not read by AI yet');
    expect(light('old/d.js')).toBe(
      'checked: Checked. Another AI model read it, or Linie asked other questions then, so AI is to read it again',
    );
    expect(light('old')).toBe('checked: All checked. AI read 0 of 1 file');
    expect(light('lib')).toBe('checked: All checked. AI read 1 of 3 files');
    // A single file that was not checked leaves the whole folder hollow.
    expect(light('new/c.ts')).toBe('none: Not checked yet');
    expect(light('new')).toBe('none: Partly checked. 1 file not checked');
    expect(light('art')).toBeNull();
    // A folder is never fuller than a folder inside it, though files that no model reads do not
    // hold back the folder that they are in.
    expect(light('ops/deploy.sh')).toBe('read: Checked and read by AI');
    expect(light('ops/notes')).toBe('checked: All checked. AI does not read these kinds of files');
    expect(light('ops')).toBe(
      'checked: All checked. AI read all 1 file of kinds it reads, but some folders inside have none',
    );
    expect(tree.depth).toBe('none');
  });

  it('stays quick for a very large project', () => {
    const many = Array.from({ length: 100_000 }, (_, n) =>
      file(`packages/p${n % 500}/src/f${n % 40}/file-${n}.ts`),
    );
    // Not the time that passes, which depends on what else the computer does.
    const started = process.threadCpuUsage();
    expect(visibleRows(buildTree(many, counts), () => true).length).toBeGreaterThan(100_000);
    const { user, system } = process.threadCpuUsage(started);
    expect((user + system) / 1000).toBeLessThan(3000);
  });
});

it('picks colors by the name of a file', () => {
  const names = ['src/a.TS', 'Dockerfile', '.npmrc', 'x/page.vue', 'a.unknown', 'LICENSE'];
  expect(names.map(languageOf)).toEqual([
    'typescript',
    'dockerfile',
    'ini',
    'html',
    'plaintext',
    'plaintext',
  ]);
});
