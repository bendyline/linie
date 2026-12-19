import { posix } from 'node:path';

const MAX_LINE = 500;
const SCRIPT = /\.(?:[cm]?[jt]sx?)$/;
/** What `./a.js` may be called on disk, as TypeScript files import each other by their built names. */
const ENDINGS = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'];

/**
 * The files of a project that one of its files imports. Reads the text only,
 * so it misses names that are put together while the program runs.
 */
export function importsOf(path: string, text: string, files: ReadonlySet<string>): string[] {
  const lines = text.split('\n').filter((line) => line.length <= MAX_LINE);
  const found = SCRIPT.test(path)
    ? lines.flatMap((line) => scriptImports(path, line, files))
    : path.endsWith('.py')
      ? withoutParentheses(lines).flatMap((line) => pythonImports(path, line, files))
      : [];
  return [...new Set(found)].filter((other) => other !== path);
}

function scriptImports(path: string, line: string, files: ReadonlySet<string>): string[] {
  const names = line.matchAll(
    /(?:\bfrom|\bimport|\brequire\(|\bimport\()\s{0,10}['"](\.{1,2}\/[^'"]+)['"]/g,
  );
  return [...names].flatMap(([, name = '']) => {
    const plain = posix.join(posix.dirname(path), name);
    const stem = plain.replace(/\.[cm]?jsx?$/, '');
    const candidates = [
      ...ENDINGS.map((ending) => plain + ending),
      ...ENDINGS.map((ending) => stem + ending),
      ...ENDINGS.slice(1).map((ending) => `${plain}/index${ending}`),
    ];
    return candidates.find((candidate) => files.has(candidate)) ?? [];
  });
}

/** Python puts long lists of names in parentheses, over many lines. This puts them on one. */
function withoutParentheses(lines: readonly string[]): string[] {
  return lines
    .join('\n')
    .replace(
      /^([ \t]*from[ \t]+[\w.]+[ \t]+import)[ \t]*\(([^()]{1,4000})\)/gm,
      (_, start: string, names: string) =>
        `${start} ${names.replace(/#.*$/gm, '').replace(/\s+/g, ' ').trim()}`,
    )
    .split('\n');
}

function pythonImports(path: string, line: string, files: ReadonlySet<string>): string[] {
  const [, from, names = '', plain] =
    // No two neighbors here may match the same character, or a crafted line takes very long.
    /^\s*(?:from\s+([\w.]+)\s+import\s+(.+)|import\s+([\w.]+(?:\s*,\s*[\w.]+)*))/.exec(line) ?? [];
  if (plain) return plain.split(',').flatMap((name) => pythonModule(name.trim(), files));
  if (from === undefined) return [];

  const dots = /^\.*/.exec(from)?.[0].length ?? 0;
  const steps = path.split('/').slice(0, -dots || undefined);
  const base = [...(dots > 0 ? steps : []), ...from.slice(dots).split('.')].filter(Boolean);
  const inside = names
    .replace(/[()#].*$/, '')
    .split(',')
    .map((name) => name.trim().split(/\s/)[0] ?? '')
    .filter((name) => /^\w+$/.test(name))
    .flatMap((name) => pythonModule([...base, name].join('.'), files));
  return inside.length > 0 ? inside : pythonModule(base.join('.'), files);
}

function pythonModule(name: string, files: ReadonlySet<string>): string[] {
  const path = name.replaceAll('.', '/');
  // The code of a project is often in `src`.
  const candidates = ['', 'src/'].flatMap((root) => [
    `${root}${path}.py`,
    `${root}${path}/__init__.py`,
  ]);
  return candidates.filter((candidate) => files.has(candidate)).slice(0, 1);
}
