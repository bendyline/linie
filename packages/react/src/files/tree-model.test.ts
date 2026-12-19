import type { FileSummary, Finding, Severity } from '@bendyline/linie';
import { describe, expect, it } from 'vitest';
import { languageOf } from './language.ts';
import { buildTree, countByPath, filterFiles, foldersAbove, visibleRows } from './tree-model.ts';

const file = (path: string, status: FileSummary['status'] = 'analyzed'): FileSummary => ({
  path,
  status,
});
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

  it('stays quick for a very large project', () => {
    const many = Array.from({ length: 100_000 }, (_, n) =>
      file(`packages/p${n % 500}/src/f${n % 40}/file-${n}.ts`),
    );
    const started = performance.now();
    expect(visibleRows(buildTree(many, counts), () => true).length).toBeGreaterThan(100_000);
    expect(performance.now() - started).toBeLessThan(3000);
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
