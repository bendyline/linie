import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { extractGezkVerified, loadMarkdownCatalog } from '@bendyline/gezel-knowledge';
import { Catalog } from '@bendyline/linie-engine/catalog';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const help = resolve(import.meta.dirname, '../../help');
const LINK = /knowledge:\/\/bendyline\/linie-help\/([\w-]+)/g;

let folder: string;
let catalog: Catalog;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'linie-help-'));
  await extractGezkVerified(join(help, 'help.gezk'), folder);
  catalog = new Catalog(folder);
});

afterAll(async () => {
  catalog?.close();
  await rm(folder, { recursive: true, force: true, maxRetries: 5 });
});

const articles = () => catalog.page({ limit: 200 }).documents.map(({ id }) => catalog.article(id));

describe('the help', () => {
  it('was built from the articles next to it. If not, run `pnpm build:help`', async () => {
    const source = await loadMarkdownCatalog(join(help, 'content'), {
      language: 'en',
      uri: { publisherId: 'bendyline', catalogId: 'linie-help' },
    });
    const written = source.documents.map(({ id, title, summary, markdown }) => ({
      id,
      title,
      summary,
      markdown,
    }));
    const built = articles().map((article) => ({
      id: article?.id,
      title: article?.title,
      summary: article?.summary,
      markdown: article?.markdown,
    }));
    const byId = (a: { id?: string | undefined }, b: { id?: string | undefined }) =>
      (a.id ?? '') < (b.id ?? '') ? -1 : 1;
    expect(built.sort(byId)).toEqual(written.sort(byId));
    expect(catalog.topics().map(({ name }) => name)).toEqual(
      [...source.topics]
        .sort((a, b) => ((a.sortKey ?? '') < (b.sortKey ?? '') ? -1 : 1))
        .map(({ name }) => name),
    );
  });

  it('has no link that leads nowhere', () => {
    const links = articles().flatMap((article) =>
      [...(article?.markdown.matchAll(LINK) ?? [])].map(([, id]) => id as string),
    );
    expect(links.length).toBeGreaterThan(10);
    for (const id of links) expect(catalog.article(id), id).not.toBeNull();
    // A relative link that the build did not understand stays as it was.
    for (const article of articles()) expect(article?.markdown).not.toMatch(/\]\([^)]*\.md/);
  });
});

describe('a catalog', () => {
  it('lists the articles of a topic in their order, and pages through them', () => {
    const [start] = catalog.topics();
    expect(start).toMatchObject({ id: 'start', parentId: null, totalDocumentCount: 3 });
    const titles = (request: Parameters<Catalog['page']>[0]) =>
      catalog.page(request).documents.map(({ id }) => id);
    expect(titles({ topicId: 'start', limit: 50 })).toEqual([
      'welcome',
      'what-to-check',
      'the-buttons',
    ]);
    expect(titles({ topicId: 'start', offset: 1, limit: 1 })).toEqual(['what-to-check']);
  });

  it('lists everything in the order of the topics', () => {
    const order = catalog.topics().map(({ id }) => id);
    const places = articles().map((article) => order.indexOf(article?.topicId ?? ''));
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it('opens a list around an article', () => {
    const { documents, offset, total } = catalog.page({ around: 'stored', limit: 4 });
    expect(documents.map(({ id }) => id)).toContain('stored');
    expect(offset).toBeGreaterThan(0);
    expect(total).toBe(23);
  });

  it('finds an article by its name, its other names and its text', () => {
    expect(catalog.search('dismissing')[0]).toMatchObject({ documentId: 'dismissing' });
    expect(catalog.search('false alarm').map(({ documentId }) => documentId)).toContain(
      'dismissing',
    );
    const hits = catalog.search('robots.txt');
    expect(hits.map(({ documentId }) => documentId)).toContain('websites');
    expect(new Set(hits.map(({ documentId }) => documentId)).size).toBe(hits.length);
    for (const { snippet } of hits) expect(snippet).not.toMatch(/[*`|]|\]\(/);
  });

  it('answers questions that make no sense', () => {
    expect(catalog.article("x' OR 1=1 --")).toBeNull();
    expect(catalog.page({ topicId: 'nothing', limit: 10 })).toMatchObject({
      documents: [],
      total: 0,
    });
    for (const text of ['"', '*', 'NEAR(', '- -', 'title:x']) {
      expect(Array.isArray(catalog.search(text))).toBe(true);
    }
  });
});
