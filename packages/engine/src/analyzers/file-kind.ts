import type { Place } from '@bendyline/linie';

/**
 * What a file is, judged by its path alone. Analysis depends on a file's
 * content and its kind, never on the rest of its path, so one result serves
 * every copy of the file.
 */
export type FileKind =
  | 'javascript'
  | 'python'
  | 'shell'
  | 'code'
  | 'markup'
  | 'text'
  | 'package-json'
  | 'package-lock'
  | 'npmrc'
  | 'git-config'
  | 'git-hook'
  | 'workflow'
  | 'editor-tasks'
  | 'agent-settings'
  | 'mcp-config'
  | 'devcontainer'
  | 'python-path-file'
  | 'gyp'
  | 'scanner-config';

const BY_NAME: Readonly<Record<string, FileKind>> = {
  'package.json': 'package-json',
  'package-lock.json': 'package-lock',
  'npm-shrinkwrap.json': 'package-lock',
  '.npmrc': 'npmrc',
  'binding.gyp': 'gyp',
  '.mcp.json': 'mcp-config',
  'devcontainer.json': 'devcontainer',
  '.devcontainer.json': 'devcontainer',
  dockerfile: 'shell',
  makefile: 'shell',
  justfile: 'shell',
  '.envrc': 'shell',
};

const SCANNER_CONFIG = new Set([
  '.semgrepignore',
  '.gitleaksignore',
  '.gitleaks.toml',
  '.trivyignore',
  '.trivyignore.yaml',
  '.snyk',
  '.grype.yaml',
  '.bandit',
  '.checkov.yaml',
  '.checkov.yml',
  '.nsprc',
  'audit-ci.json',
  'osv-scanner.toml',
  'zizmor.yml',
  '.trufflehogignore',
]);

const BY_EXTENSION: Readonly<Record<string, FileKind>> = {
  pth: 'python-path-file',
  gyp: 'gyp',
  gypi: 'gyp',
};
const EXTENSIONS: readonly [FileKind, string][] = [
  ['javascript', 'js cjs mjs jsx ts cts mts tsx vue svelte astro'],
  ['python', 'py pyw pyi'],
  ['shell', 'sh bash zsh fish ksh ps1 psm1 bat cmd mk dockerfile'],
  [
    'code',
    'rb php pl pm lua go rs java kt kts scala cs fs swift c h cc cpp cxx hpp m mm r jl ex exs erl clj groovy gradle dart zig nim sol sql tf hcl cmake',
  ],
  ['markup', 'html htm xhtml xml svg css scss less'],
];
for (const [kind, extensions] of EXTENSIONS) {
  for (const extension of extensions.split(' ')) {
    (BY_EXTENSION as Record<string, FileKind>)[extension] = kind;
  }
}

/** Files that run code when someone opens or works in the folder, by where they sit. */
const BY_PATH: readonly [RegExp, FileKind][] = [
  // Worktrees and submodules have their own, in folders with any name.
  [/(^|\/)\.git\/((modules|worktrees)\/.+\/)?config(\.worktree)?$/, 'git-config'],
  // Git ships `.sample` hooks with every new repository, and never runs them.
  [/(^|\/)\.git\/(modules\/.+\/)?hooks\/[^/]+(?<!\.sample)$/, 'git-hook'],
  [/(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/, 'workflow'],
  [/(^|\/)\.vscode\/tasks\.json$/, 'editor-tasks'],
  [/(^|\/)\.(claude|gemini)\/settings(\.local)?\.json$/, 'agent-settings'],
  [/(^|\/)\.(cursor|vscode)\/mcp\.json$/, 'mcp-config'],
];

export function fileKind(path: string): FileKind {
  const lower = path.toLowerCase();
  for (const [pattern, kind] of BY_PATH) if (pattern.test(lower)) return kind;
  const name = lower.slice(lower.lastIndexOf('/') + 1);
  if (SCANNER_CONFIG.has(name)) return 'scanner-config';
  if (Object.hasOwn(BY_NAME, name)) return BY_NAME[name] as FileKind;
  const extension = name.slice(name.lastIndexOf('.') + 1);
  return Object.hasOwn(BY_EXTENSION, extension) ? (BY_EXTENSION[extension] as FileKind) : 'text';
}

/** Kinds whose text is run by something, so a suspicious pattern in it matters more. */
export function isExecutable(kind: FileKind): boolean {
  return kind !== 'text' && kind !== 'markup' && kind !== 'package-lock';
}

const PLACES: readonly [Place, RegExp][] = [
  [
    'vendored',
    /(^|\/)(node_modules|vendor|vendored|third[-_]?party|external|\.upstream|bower_components|site-packages)\//i,
  ],
  [
    'generated',
    /(^|\/)(dist|dist-[^/]+|build|out|target|coverage|\.next|\.vite|[^/]*-cache|playwright-report|__pycache__)\/|\.min\.(js|css)$|[.-](generated|bundle)\.[^/]+$/i,
  ],
  [
    'test',
    /(^|\/)(_{0,2}(tests?|mocks?|fixtures?|specs?)_{0,2}|test[-_]?(data|fixtures?|utils)|testing|examples?|samples?|e2e)\/|[._-](test|spec|fixture)\.[^/]+$/i,
  ],
  // What test runners load beside the tests, often at the top of a project.
  [
    'test',
    /(^|\/)((vitest|jest|playwright|cypress|karma|mocha)[.-]([\w-]+\.)*(setup|config|conf|workspace)\.[^/]+|setup[-_]?tests?\.[^/]+|conftest\.py)$/i,
  ],
];

/** What part a file plays in its project, judged by its path. */
export function placeOf(path: string): Place {
  return PLACES.find(([, pattern]) => pattern.test(path))?.[0] ?? 'source';
}
