import { type CatalogDocumentMeta, CatalogHandle } from '@bendyline/gezel-knowledge';
import type {
  CatalogArticle,
  CatalogHit,
  CatalogPage,
  CatalogPageRequest,
  CatalogTopic,
} from '@bendyline/linie';

const MAX_HITS = 20;
const SNIPPET_LENGTH = 200;

/** Reads an unpacked `.gezk` catalog, such as Linie's help. Needs no model and never writes to it. */
export class Catalog {
  readonly #handle: CatalogHandle;

  constructor(folder: string) {
    this.#handle = CatalogHandle.open(folder);
  }

  close(): void {
    this.#handle.close();
  }

  topics(): CatalogTopic[] {
    return this.#handle.topics().map(({ id, parentId, name, totalDocumentCount }) => ({
      id,
      parentId,
      name,
      totalDocumentCount,
    }));
  }

  page({ topicId, offset = 0, around, limit }: CatalogPageRequest): CatalogPage {
    const scope = topicId === undefined ? {} : { topicId };
    const position = around === undefined ? null : this.#handle.documentPosition(around, scope);
    const start = position === null ? offset : Math.max(0, position - Math.floor(limit / 2));
    const { documents, total } = this.#handle.documentsPage({ ...scope, offset: start, limit });
    return { documents: documents.map(entry), total, offset: start };
  }

  article(id: string): CatalogArticle | null {
    const found = this.#handle.getDocument(id);
    if (!found) return null;
    const { markdown, topicId, sourceUrl, sourceUpdatedAt, attribution } = found;
    return { ...entry(found), markdown, topicId, sourceUrl, sourceUpdatedAt, attribution };
  }

  /**
   * One hit for each article: first those that the title or summary names, then
   * those with a fitting passage, which shows why they are here.
   */
  search(text: string): CatalogHit[] {
    const shards = this.#handle.shards.map(({ id }) => id);
    const passages = new Map<string, string>();
    for (const { documentId, text: passage } of this.#handle.searchChunksFts(
      text,
      shards,
      MAX_HITS * 3,
    )) {
      if (!passages.has(documentId)) passages.set(documentId, passage);
    }
    const named = this.#handle.searchDocumentsFts(text, MAX_HITS).map((hit) => hit.documentId);
    return [...new Set([...named, ...passages.keys()])].slice(0, MAX_HITS).flatMap((id) => {
      const found = this.#handle.getDocument(id);
      if (!found) return [];
      const passage = plainText(passages.get(id) ?? '');
      const { title, summary } = entry(found);
      const snippet = (named.includes(id) ? summary || passage : passage || summary) || null;
      return [{ id, documentId: id, title, snippet }];
    });
  }
}

const entry = ({ id, title, slug, summary, ordinal }: CatalogDocumentMeta) => ({
  id,
  title: withoutMarks(title),
  slug,
  summary: summary && withoutMarks(summary),
  ordinal,
});

/** Titles and summaries are text, but some sources mark code in them all the same. */
const withoutMarks = (text: string) => text.replaceAll('`', '');

/** A line of text from Markdown, for a list. What it leaves out only has to look right. */
function plainText(markdown: string): string {
  const text = markdown
    .replace(/^\s*#+\s.*$/gm, '')
    .replace(/^\s*\|?[\s|:-]+\|?\s*$/gm, '')
    .replace(/^\s*(?:[-*]|\d+\.)\s+/gm, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > SNIPPET_LENGTH ? `${text.slice(0, SNIPPET_LENGTH)}…` : text;
}
