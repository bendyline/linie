import {
  type KnowledgeCatalogSource,
  KnowledgeCatalogViewer,
} from '@bendyline/gezel-app-kit/react';
import type { CatalogId, LinieHost } from '@bendyline/linie';
import { type ReactNode, useMemo } from 'react';
import { Markdown } from './markdown.tsx';

export interface CatalogPageProps {
  host: LinieHost;
  catalog: CatalogId;
  name: string;
  /** Another version starts afresh. */
  version: string;
  searchLabel: string;
  /** Below the name. */
  children?: ReactNode;
  overview?: ReactNode;
  /** The open article, or null for none. */
  articleId: string | null;
  onOpen(articleId: string): void;
}

/** The id that links between the articles of each catalog use. */
const LINK_IDS: Record<CatalogId, string> = {
  help: 'linie-help',
  security: 'bendyline-security-reference',
};

/** Articles on this computer, to browse, search and read. Nothing here needs the network. */
export function CatalogPage(props: CatalogPageProps) {
  const { host, catalog, name } = props;
  const source = useMemo(() => sourceOf(host, catalog), [host, catalog]);
  return (
    <section className="linie-catalog" aria-label={name}>
      <KnowledgeCatalogViewer
        catalog={{ id: LINK_IDS[catalog], publisherId: 'bendyline', name, version: props.version }}
        header={
          <div>
            <h1>{name}</h1>
            {props.children}
          </div>
        }
        overview={props.overview}
        source={source}
        documentId={props.articleId}
        onOpenDocument={props.onOpen}
        renderArticle={({ markdown }) => <Markdown text={markdown} />}
        labels={{
          documents: 'Articles',
          allDocuments: 'All articles',
          search: props.searchLabel,
          listFailed: 'The articles could not be loaded.',
          articleMissing: 'There is no such article.',
        }}
      />
    </section>
  );
}

const sourceOf = (host: LinieHost, catalog: CatalogId): KnowledgeCatalogSource => ({
  topics: () => host.getCatalogTopics(catalog),
  documents: (request) => host.getCatalogPage(catalog, request),
  read: (articleId) => host.getCatalogArticle(catalog, articleId),
  search: (text) => host.searchCatalog(catalog, text),
});
