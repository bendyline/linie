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
 * into links, images, markup or Squisq templates.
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

export function table(
  header: readonly string[],
  rows: readonly (readonly Inline[])[],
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
          cells.map((cell) => [cell]),
          false,
        ),
      ),
    ],
  };
}
