import { printable } from '@bendyline/linie';
import type {
  MarkdownBlockNode,
  MarkdownHeading,
  MarkdownInlineNode,
  MarkdownTable,
} from '@bendyline/squisq/markdown';

/**
 * Small builders for report documents. Anything that came from a scanned file
 * must go through `quoted`. It keeps the text as code, which no viewer turns
 * into links, images, markup or Squisq templates. Titles, details and other
 * sentences go through `prose`, which does the same to every word that could be
 * more than a word. That goes for the fixed checks too: some of them pass on
 * what a public database says.
 */

export type Inline = string | MarkdownInlineNode;

/** Linie's own words. Never pass text from a scanned file. */
const inline = (parts: readonly Inline[]): MarkdownInlineNode[] =>
  parts.map((part) => (typeof part === 'string' ? { type: 'text', value: part } : part));

export function quoted(untrusted: string): MarkdownInlineNode {
  // An empty code span cannot be written in Markdown.
  return { type: 'inlineCode', value: printable(untrusted) || ' ' };
}

export function strong(text: string): MarkdownInlineNode {
  return { type: 'strong', children: [{ type: 'text', value: text }] };
}

/**
 * A word, or a number, with the punctuation around it, or only that. No viewer makes anything of one, whatever
 * stands next to it. A name with a dot inside is not one, because it can become a link.
 */
const PLAIN_WORD =
  /^["'“”‘’(]*(?:[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*%?|\d+(?:[.,]\d+)?%?|[—–/-]|e\.g|i\.e)["'“”‘’)]*[.,;:!?]*["'“”‘’)]*$|^[.,;:!?)]+$/u;
/**
 * What a model put between backticks, also when that begins and ends with some of its own, a run of
 * characters without a space, or a lone backtick.
 */
const PIECE = /(\s*)(?:`([^`\s][^`\n]*)`|(?<!`)` (`{2,3}|`{2}[^\n]*?`{2}) `(?!`)|([^\s`]+)|`)/g;

/**
 * Sentences that somebody else may have written, to be read as sentences. Only plain words stay text. Everything
 * else becomes code: names, paths, addresses, markup. So nothing in it can act.
 */
export function prose(untrusted: string): Inline[] {
  const pieces: { isCode: boolean; value: string }[] = [];
  /** `joins`: goes on in the same piece of code. What a model marked as code stays on its own. */
  const add = (isCode: boolean, space: string, value: string, joins = true) => {
    const last = pieces.at(-1);
    if (value === '') return;
    if (last && last.isCode === isCode && joins) last.value += space + value;
    else if (!last) pieces.push({ isCode, value });
    else if (isCode && last.isCode) pieces.push({ isCode: false, value: ' ' }, { isCode, value });
    else if (isCode) {
      last.value += space;
      pieces.push({ isCode, value });
    } else pieces.push({ isCode, value: space + value });
  };
  let isMarked = false;
  for (const [, white = '', name, padded, word = '`'] of untrusted.matchAll(PIECE)) {
    const marked = name ?? padded;
    const space = white && ' ';
    if (marked !== undefined) add(true, space, marked, false);
    else if (PLAIN_WORD.test(word)) add(false, space, word);
    else {
      const [before, code, after] = bare(word);
      add(false, space, before);
      add(true, before ? '' : space, code, !isMarked);
      add(false, '', after);
    }
    isMarked = marked !== undefined;
  }
  const parts = pieces.map(({ isCode, value }) => (isCode ? quoted(value) : value));
  return parts.length > 0 ? parts : [quoted('')];
}

/** Take the punctuation of the sentence off a name in it: `(src/a.js),` is about `src/a.js`. */
function bare(word: string): [string, string, string] {
  const [, start = '', most = '', end = ''] =
    /^(.*?)([^.,;:!?].*?)?([.,;:!?]*)$/su.exec(word) ?? [];
  const name = start + most;
  if (name === '') return ['', word, ''];
  if (/^\([^()]+\)$/.test(name)) return ['(', name.slice(1, -1), `)${end}`];
  if (/^\([^()]+$/.test(name)) return ['(', name.slice(1), end];
  if (/^[^()]+\)$/.test(name)) return ['', name.slice(0, -1), `)${end}`];
  return ['', name, end];
}

/** The same for a longer text, in which lines and lists stay what they are. */
export function proseBlocks(untrusted: string): MarkdownBlockNode[] {
  const blocks: MarkdownBlockNode[] = [];
  let items: Inline[][] = [];
  const endList = () => {
    if (items.length > 0) blocks.push(list(items));
    items = [];
  };
  for (const raw of untrusted.split(/\r\n|\n|\r/)) {
    const line = raw.trim().replace(/\*\*(?=\S)([^*]+?)(?<=\S)\*\*/g, '$1');
    if (line === '') continue;
    const [, item] = /^(?:[-*•]|\d{1,3}[.)])\s+(.+)$/.exec(line) ?? [];
    if (item) {
      items.push(prose(item));
      continue;
    }
    endList();
    const [, title] = /^#{1,6}\s+(.+)$/.exec(line) ?? [];
    blocks.push(title ? paragraph(bold(prose(title))) : paragraph(...prose(line)));
  }
  endList();
  return blocks;
}

/** Set apart from Linie's own words, as what somebody else said. */
export function quote(...children: MarkdownBlockNode[]): MarkdownBlockNode {
  return { type: 'blockquote', children };
}

export function bold(parts: readonly Inline[]): MarkdownInlineNode {
  return { type: 'strong', children: inline(parts) };
}

/** Lines of code. Each must start with something of Linie's own, such as its number. */
export function codeBlock(lang: string, lines: readonly string[]): MarkdownBlockNode {
  return { type: 'code', lang, value: lines.join('\n') };
}

export function heading(depth: MarkdownHeading['depth'], ...parts: Inline[]): MarkdownBlockNode {
  return { type: 'heading', depth, children: inline(parts) };
}

export function paragraph(...parts: Inline[]): MarkdownBlockNode {
  return { type: 'paragraph', children: inline(parts) };
}

export function list(items: readonly (readonly Inline[])[]): MarkdownBlockNode {
  return {
    type: 'list',
    ordered: false,
    spread: false,
    children: items.map((parts) => ({
      type: 'listItem',
      spread: false,
      children: [{ type: 'paragraph', children: inline(parts) }],
    })),
  };
}

/** A cell is one part, or several. */
export function table(
  header: readonly string[],
  rows: readonly (readonly (Inline | readonly Inline[])[])[],
): MarkdownTable {
  const row = (cells: readonly (readonly Inline[])[], isHeader: boolean) => ({
    type: 'tableRow' as const,
    children: cells.map((parts) => ({
      type: 'tableCell' as const,
      isHeader,
      children: inline(parts),
    })),
  });
  return {
    type: 'table',
    children: [
      row(
        header.map((cell) => [cell]),
        true,
      ),
      ...rows.map((cells) =>
        row(
          cells.map((cell) => (Array.isArray(cell) ? cell : [cell as Inline])),
          false,
        ),
      ),
    ],
  };
}
