/** The language that a file's name suggests, as squisq calls it. Only colors depend on this. */
const LANGUAGES: Readonly<Record<string, string>> = {
  javascript: 'js cjs mjs jsx',
  typescript: 'ts cts mts tsx',
  json: 'json',
  jsonc: 'jsonc json5 webmanifest',
  html: 'html htm xhtml vue svelte astro',
  xml: 'xml svg xsd xsl plist csproj props targets',
  css: 'css',
  scss: 'scss',
  less: 'less',
  markdown: 'md mdx markdown',
  yaml: 'yml yaml',
  ini: 'ini cfg conf toml properties npmrc editorconfig gitconfig env',
  shell: 'sh bash zsh ksh fish bashrc zshrc envrc',
  dockerfile: 'dockerfile',
  python: 'py pyi pyw pth',
  ruby: 'rb gemspec rakefile gemfile',
  php: 'php',
  java: 'java',
  kotlin: 'kt kts gradle',
  swift: 'swift',
  go: 'go',
  rust: 'rs',
  cpp: 'c h cc cpp cxx hpp hh m mm',
  csharp: 'cs',
  lua: 'lua',
  sql: 'sql',
};
const BY_ENDING = new Map(
  Object.entries(LANGUAGES).flatMap(([language, endings]) =>
    endings.split(' ').map((ending) => [ending, language] as const),
  ),
);

export function languageOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  // Also finds names without an ending, such as `Dockerfile` and `.npmrc`.
  return BY_ENDING.get(name.slice(name.lastIndexOf('.') + 1)) ?? 'plaintext';
}
