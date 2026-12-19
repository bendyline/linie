import { MarkdownRenderer } from '@bendyline/squisq-react/markdown';
import { parseMarkdown } from '@bendyline/squisq/markdown';
import { useMemo } from 'react';

type Nodes = ReturnType<typeof parseMarkdown>['children'];

/** What all kinds of Markdown nodes have in common, as far as this file needs it. */
interface Node {
  type: string;
  value?: string;
  url?: string;
  alt?: string | null;
  children?: Node[];
}

/**
 * Shows Markdown in which nothing can act. Only links between the articles of a
 * catalog are links. Other addresses are text, HTML is left out, and images are
 * replaced by their description. A line that only wraps in the source does not
 * wrap here.
 */
export function Markdown({ text }: { text: string }) {
  const nodes = useMemo(
    () => (parseMarkdown(text).children as Node[]).flatMap(inert) as Nodes,
    [text],
  );
  return (
    <MarkdownRenderer
      className="linie-markdown"
      nodes={nodes}
      htmlPolicy="strip"
      // Squisq always allows web links as well. `inert` takes those out.
      linkSchemes={['knowledge']}
    />
  );
}

function inert(node: Node): Node[] {
  if (node.type === 'text')
    return [{ ...node, value: node.value?.replace(/\s*\n\s*/g, ' ') ?? '' }];
  if (node.type === 'image' || node.type === 'imageReference') {
    return [{ type: 'text', value: node.alt ?? '' }];
  }
  const children = node.children?.flatMap(inert);
  if (node.type === 'linkReference') return children ?? [];
  if (node.type === 'link' && !node.url?.startsWith('knowledge://')) {
    const label = children ?? [];
    // Brackets that look like a link to another page, but name none.
    if (!node.url) return label;
    const isAddress = label.length === 1 && node.url?.endsWith(label[0]?.value ?? ' ');
    return isAddress ? label : [...label, { type: 'text', value: ` (${node.url})` }];
  }
  return [children ? { ...node, children } : node];
}
