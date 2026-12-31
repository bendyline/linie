import { posix } from 'node:path';
import { z } from 'zod';
import { placeOf } from '../analyzers/file-kind.ts';

const MAX_LINE = 500;
const SCRIPT = /\.(?:[cm]?[jt]sx?)$/;
/** What `./a.js` may be called on disk, as TypeScript files import each other by their built names. */
const ENDINGS = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'];

/** A project with more packages than this is read as if the rest had no names. */
const MAX_PACKAGES = 1_000;
const ManifestSchema = z.object({ name: z.string().max(214) });

/** The npm packages that a project holds, by name, with the folder of each. */
export type Packages = ReadonlyMap<string, string>;
const NO_PACKAGES: Packages = new Map();

/** Packages of one repository import each other by name, and not by path. */
export function packagesOf(
  paths: Iterable<string>,
  read: (path: string) => string | null,
): Packages {
  const packages = new Map<string, string>();
  const manifests = [...paths].filter(
    (path) => posix.basename(path) === 'package.json' && placeOf(path) === 'source',
  );
  // Two of the same name are a mistake or a trick. The one nearest to the top counts.
  const depth = (path: string) => path.split('/').length;
  manifests.sort((a, b) => depth(a) - depth(b) || (a < b ? -1 : 1));
  for (const path of manifests.slice(0, MAX_PACKAGES)) {
    const name = nameIn(read(path));
    if (name && !packages.has(name)) packages.set(name, posix.dirname(path));
  }
  return packages;
}

function nameIn(manifest: string | null): string | undefined {
  try {
    return ManifestSchema.safeParse(JSON.parse(manifest ?? '')).data?.name;
  } catch {
    return undefined;
  }
}

/**
 * The files of a project that one of its files imports. Reads the text only,
 * so it misses names that are put together while the program runs.
 */
export function importsOf(
  path: string,
  text: string,
  files: ReadonlySet<string>,
  packages: Packages = NO_PACKAGES,
): string[] {
  const lines = text.split('\n').filter((line) => line.length <= MAX_LINE);
  const found = SCRIPT.test(path)
    ? lines.flatMap((line) => scriptImports(path, line, files, packages))
    : path.endsWith('.py')
      ? withoutParentheses(lines).flatMap((line) => pythonImports(path, line, files))
      : [];
  return [...new Set(found)].filter((other) => other !== path);
}

function scriptImports(
  path: string,
  line: string,
  files: ReadonlySet<string>,
  packages: Packages,
): string[] {
  const names = line.matchAll(
    /(?:\bfrom|\bimport|\brequire\(|\bimport\()\s{0,10}['"]([^'"]+)['"]/g,
  );
  return [...names].flatMap(([, name = '']) => {
    const places = /^\.{1,2}\//.test(name)
      ? [posix.join(posix.dirname(path), name)]
      : placesInPackage(name, packages);
    return places.flatMap((place) => scriptAt(place, files)).slice(0, 1);
  });
}

function scriptAt(plain: string, files: ReadonlySet<string>): string[] {
  const stem = plain.replace(/\.[cm]?jsx?$/, '');
  const candidates = [
    ...ENDINGS.map((ending) => plain + ending),
    ...ENDINGS.map((ending) => stem + ending),
    ...ENDINGS.slice(1).map((ending) => `${plain}/index${ending}`),
  ];
  return candidates.filter((candidate) => files.has(candidate)).slice(0, 1);
}

/**
 * Where the source of `@shop/core/money` may be. What a package says it exports are its built files,
 * and nearly all keep the source of those in `src`, under the same names.
 */
function placesInPackage(name: string, packages: Packages): string[] {
  const [, packageName = '', inside = 'index'] =
    /^((?:@[^/]+\/)?[^/]+)(?:\/(.+))?$/.exec(name) ?? [];
  const folder = packages.get(packageName);
  if (folder === undefined) return [];
  return [posix.join(folder, 'src', inside), posix.join(folder, inside)];
}

/** Functions and classes anywhere, and other names only at the start of a line, as those inside are local. */
const DECLARES =
  /(?:^(?:export\s{1,10})?(?:declare\s{1,10})?(?:interface|type|enum|const|let|var)|\b(?:function\*?|class|def|func|fn))\s{1,10}([A-Za-z_$][\w$]{2,99})/g;
const IMPORTS = /^\s*(?:import\b|from\b|export\b.*\bfrom\b|\}\s*from\b)|\brequire\(/;
/** The first line of a list of names, to import or to pass on, that goes on below it. */
const OPENS_LIST =
  /^\s*(?:(?:import|export)(?:\s+type)?(?:\s+[\w$]+\s*,)?\s*\{[^}]*|from\s+[\w.]+\s+import\s*\([^)]*)$/;
const CLOSES_LIST = /[})]/;
/** The name of a function that is called, or of a component. */
const CALLED = /[\w$]+(?=\s{0,9}\()|(?<=<)[\w$]+/g;
const COMMENT = /^\s*(?:\/\/|\/\*|\*(?:[\s*/]|$)|#\s|<!--)/;

/**
 * The lines where a file uses what another one declares, those about the code around `line` first.
 * It goes by names alone, so that it works in any language. Lines that import a name, pass it on or
 * only write about it are no use of it.
 */
export function usesOf(declaring: readonly string[], line: number, using: readonly string[]) {
  const names = declaring.flatMap((text, index) =>
    text.length > MAX_LINE
      ? []
      : [...text.matchAll(DECLARES)].map(([, name = '']) => ({ name, at: index + 1 })),
  );
  // The nearest name above the line is most often that of the function around it.
  const above = names.filter(({ at }) => at <= line).reverse();
  const wanted = [...new Set([...above, ...names].map(({ name }) => name))];
  let isInList = false;
  const words = using.map((text) => {
    if (text.length > MAX_LINE) return null;
    const wasInList = isInList;
    isInList = wasInList ? !CLOSES_LIST.test(text) : OPENS_LIST.test(text);
    if (wasInList || isInList || IMPORTS.test(text) || COMMENT.test(text)) return null;
    return { calls: new Set(text.match(CALLED)), all: new Set(text.match(/[\w$]+/g)) };
  });
  const linesWith = (name: string, kind: 'calls' | 'all') =>
    words.flatMap((own, index) => (own?.[kind].has(name) ? [index + 1] : []));
  // A call shows what is handed over. The name of a type does not.
  return [
    ...new Set(wanted.flatMap((name) => [...linesWith(name, 'calls'), ...linesWith(name, 'all')])),
  ];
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
