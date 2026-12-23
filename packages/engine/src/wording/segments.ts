/**
 * What a piece of a file is. It decides who gets to see it, and what is worth showing to a model.
 */
export const PARTS = [
  'comment',
  /** Code outside of strings and comments. */
  'name',
  /** A string without a space in it, such as a key. */
  'string',
  /** A string that reads like a sentence. */
  'message',
  /** What a page or a component shows. */
  'text',
  /** Documentation and other running text. */
  'prose',
  /** Rows, such as a table or a log. */
  'data',
] as const;
export type Part = (typeof PARTS)[number];

/** How a file is written, as far as telling its parts apart goes. */
export type Family = 'c' | 'hash' | 'dash' | 'markup' | 'component' | 'json' | 'prose' | 'data';

const FAMILIES: readonly [Family, string][] = [
  [
    'c',
    'js cjs mjs ts cts mts java kt kts scala cs fs swift c h cc cpp cxx hpp m mm go rs dart zig sol groovy gradle php proto css scss less nim jsonc json5 graphql prisma',
  ],
  ['component', 'jsx tsx vue svelte astro'],
  [
    'hash',
    'py pyw pyi rb sh bash zsh fish ksh ps1 psm1 pl pm r jl ex exs cmake mk tf hcl yaml yml toml ini cfg conf env properties nix dockerfile makefile justfile gemfile rakefile po',
  ],
  ['dash', 'sql lua hs elm ada'],
  ['markup', 'html htm xhtml xml svg resx xaml plist'],
  ['json', 'json webmanifest ipynb arb'],
  ['data', 'csv tsv log har ndjson jsonl ldif vcf psv out'],
];
const BY_EXTENSION = new Map(
  FAMILIES.flatMap(([family, names]) => names.split(' ').map((name) => [name, family] as const)),
);

/** By name alone, as results are kept for a file's content and its family. Else running text. */
export function familyOf(path: string): Family {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  if (/^(?:dockerfile|makefile|justfile|gemfile|rakefile)(?:\.|$)/.test(name)) return 'hash';
  // Such as `.env.local` and `.gitignore`.
  if (/^\.(?:env|\w+ignore|\w+rc|gitattributes|gitconfig|editorconfig)(?:\.|$)/.test(name))
    return 'hash';
  return BY_EXTENSION.get(name.slice(name.lastIndexOf('.') + 1)) ?? 'prose';
}

export interface Run {
  part: Part;
  start: number;
  end: number;
}

interface Syntax {
  /** Each starts with something that opens it, and says what it is. In the order to try them. */
  pattern: RegExp;
}

// Each alternative can only match in one way, so none can make the engine go back and forth. A
// quote that never closes ends with its line, which keeps a mistake small.
const DOUBLE = String.raw`"(?:[^"\\\n]|\\[^\n])*"?`;
const SINGLE = String.raw`'(?:[^'\\\n]|\\[^\n])*'?`;
const BACKTICK = '`(?:[^`\\\\]|\\\\[^])*`?';
const BLOCK = String.raw`/\*(?:[^*]|\*(?!/))*(?:\*/)?`;

const SYNTAX: Record<Exclude<Family, 'prose' | 'data' | 'markup'>, Syntax> = {
  c: {
    pattern: new RegExp(
      `(?<comment>//[^\\n]*|${BLOCK})|(?<string>${DOUBLE}|${SINGLE}|${BACKTICK})`,
      'g',
    ),
  },
  component: {
    pattern: new RegExp(
      `(?<comment>//[^\\n]*|${BLOCK}|<!--(?:[^-]|-(?!->))*(?:-->)?)|(?<text>(?<=>)[^\\p{L}<>{}=;()]*\\p{L}[^<>{}=;]*(?:(?=</)|(?<!\\)\\s?)(?=\\{))|(?<=\\})[^\\p{L}<>{}=;()]*\\p{L}[^<>{}=;]*(?=</))|(?<string>${DOUBLE}|${SINGLE}|${BACKTICK})`,
      'gu',
    ),
  },
  hash: {
    pattern: new RegExp(
      `(?<comment>(?<=^|\\s)#[^\\n]*|"""(?:[^"]|"(?!""))*(?:""")?|'''(?:[^']|'(?!''))*(?:''')?)|(?<string>${DOUBLE}|${SINGLE})`,
      'gm',
    ),
  },
  dash: {
    pattern: new RegExp(`(?<comment>--[^\\n]*|${BLOCK})|(?<string>${DOUBLE}|${SINGLE})`, 'g'),
  },
  json: { pattern: new RegExp(`(?<string>${DOUBLE})`, 'g') },
};
const MARKUP = /<!--(?:[^-]|-(?!->))*(?:-->)?|<(?:script|style)\b[^>]*>|<[^>]*>?/gi;

const SENTENCE = /\p{L}\p{P}{0,3}\s{1,20}\p{P}{0,3}\p{L}/u;

/** The parts of a file, in order and without gaps. */
export function readParts(text: string, family: Family): Run[] {
  if (family === 'prose' || family === 'data') {
    return text ? [{ part: family, start: 0, end: text.length }] : [];
  }
  const runs: Run[] = [];
  if (family === 'markup') readMarkup(text, runs);
  else readCode(text, family, 0, text.length, runs);
  return runs;
}

function add(runs: Run[], part: Part, start: number, end: number): void {
  if (end > start) runs.push({ part, start, end });
}

function readCode(
  text: string,
  family: keyof typeof SYNTAX,
  from: number,
  to: number,
  runs: Run[],
): void {
  const pattern = new RegExp(SYNTAX[family].pattern);
  pattern.lastIndex = from;
  let at = from;
  for (let match = pattern.exec(text); match && match.index < to; match = pattern.exec(text)) {
    // Nothing to look at, and it would match here for ever.
    if (match[0] === '') {
      pattern.lastIndex += 1;
      continue;
    }
    const end = Math.min(to, match.index + match[0].length);
    add(runs, 'name', at, match.index);
    const { comment, text: shown } = match.groups ?? {};
    const part =
      comment !== undefined
        ? 'comment'
        : shown !== undefined
          ? 'text'
          : SENTENCE.test(match[0])
            ? 'message'
            : 'string';
    add(runs, part, match.index, end);
    at = end;
  }
  add(runs, 'name', at, to);
}

function readMarkup(text: string, runs: Run[]): void {
  let at = 0;
  const tags = new RegExp(MARKUP);
  for (let match = tags.exec(text); match; match = tags.exec(text)) {
    add(runs, 'text', at, match.index);
    at = match.index + match[0].length;
    if (match[0].startsWith('<!--')) {
      add(runs, 'comment', match.index, at);
      continue;
    }
    add(runs, 'name', match.index, at);
    const code = /^<(script|style)\b/i.exec(match[0]);
    if (!code || match[0].endsWith('/>')) continue;
    const close = new RegExp(`</${code[1]}`, 'gi');
    close.lastIndex = at;
    const end = close.exec(text)?.index ?? text.length;
    readCode(text, 'c', at, end, runs);
    at = end;
    tags.lastIndex = end;
  }
  add(runs, 'text', at, text.length);
}

/** Finds the part at an offset. Asking for offsets in order is fast. */
export function partFinder(runs: readonly Run[]): (offset: number) => Part {
  let index = 0;
  return (offset) => {
    if ((runs[index]?.start ?? 0) > offset) index = 0;
    while (index < runs.length - 1 && (runs[index] as Run).end <= offset) index += 1;
    return runs[index]?.part ?? 'prose';
  };
}
