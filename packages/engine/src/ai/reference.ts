import type { FileFinding } from '@bendyline/linie';
import type { Catalog } from '../catalog/catalog.ts';

/** What the security reference has to say, in a size that fits in a question. */
export interface Reference {
  /** Of the catalog. Answers that were given with another one are old. */
  version: string;
  /** How a kind of flaw works in the language of a file, and what stops it. Null when it has nothing. */
  about(path: string, claim: Pick<FileFinding, 'cwe' | 'title' | 'detail'>): string | null;
  /** Mistakes that are made with the functions a file uses, most fitting first. */
  typical(path: string, text: string): string[];
  /** Whether this copy can search. */
  canSearch: boolean;
  /** Articles that fit a search, most fitting first. Empty when the copy cannot search. */
  search(text: string): ReferenceHit[];
  /** One article as Markdown, or null when there is none with that id. */
  read(id: string): { title: string; markdown: string } | null;
}

export interface ReferenceHit {
  id: string;
  title: string;
  /** Why it fits: its summary, or a passage. */
  snippet: string | null;
}

const LANGUAGES: Record<string, RegExp> = {
  js: /\.[cm]?[jt]sx?$/i,
  py: /\.pyi?$/i,
  go: /\.go$/i,
  java: /\.(?:java|kts?)$/i,
  cs: /\.cs$/i,
  rb: /\.rb$/i,
  rust: /\.rs$/i,
  swift: /\.swift$/i,
  cpp: /\.(?:c|cc|cpp|cxx|h|hh|hpp)$/i,
};
/** The help of CodeQL's checks has one article for each kind of flaw and language. */
const CODEQL = /^codeql-([a-z]+)-/;
const PAGE = 200;
/** Weaknesses whose articles are about the thing itself, so that any of them fits a claim. */
const SPECIFIC = new Set([
  'CWE-22',
  'CWE-78',
  'CWE-79',
  'CWE-89',
  'CWE-94',
  'CWE-327',
  'CWE-502',
  'CWE-798',
  'CWE-918',
  'CWE-1336',
]);
/** What articles call a weakness, where that is not what Linie calls it. */
const ALSO: Record<string, readonly string[]> = {
  'CWE-1336': ['CWE-74'],
  'CWE-327': ['CWE-328', 'CWE-338', 'CWE-347', 'CWE-916'],
};
/** In nearly every title, so sharing one means nothing. */
const COMMON =
  /^(?:user|controlled|data|from|with|used|using|the|and|for|unsafe|untrusted|missing|security|improper|input|potential|via|allows?|access)$/;
/** Below this, a check is too minor or too often wrong to bring up unasked. */
const MIN_SEVERITY = 6;

const MAX_ABOUT_CHARS = 1800;
const MAX_TYPICAL = 4;
const MAX_TYPICAL_CHARS = 420;
const MAX_SEARCH_WORDS = 8;

interface Article {
  title: string;
  titleWords: ReadonlySet<string>;
  cwes: ReadonlySet<string>;
  severity: number;
  overview: string;
  advice: string;
  words: ReadonlySet<string>;
  /** The words of its examples, which name the functions that it is about. */
  codeWords: ReadonlySet<string>;
}

/** Looks things up in an open copy of the security reference. Needs no model. */
export function openReference(
  catalog: Pick<Catalog, 'page' | 'article'> & Partial<Pick<Catalog, 'search'>>,
  version: string,
): Reference {
  let byLanguage: Map<string, Article[]> | null = null;
  const articlesFor = (path: string): Article[] => {
    const language = Object.keys(LANGUAGES).find((name) => LANGUAGES[name]?.test(path));
    byLanguage ??= readArticles(catalog);
    return (language && byLanguage.get(language)) || [];
  };

  return {
    version,
    canSearch: catalog.search !== undefined,

    about(path, { cwe, title, detail }) {
      const claim = wordsOf(`${title} ${detail}`);
      const articles = articlesFor(path);
      const weaknesses = cwe ? [cwe, ...(ALSO[cwe] ?? [])] : [];
      const named = [...claim].filter((word) => !COMMON.test(word));
      const fits = (article: Article) =>
        cwe !== null && SPECIFIC.has(cwe)
          ? weaknesses.some((weakness) => article.cwes.has(weakness))
          : // The weakness is broad, such as missing validation. Then the title has to fit too.
            named.filter((word) => article.titleWords.has(word)).length >= 2;
      const [best] = rank(articles.filter(fits), articles, (article) => article.words, claim);
      // Nothing is better than an article about something else.
      if (!best) return null;
      const { title: name, overview, advice } = best.article;
      return cut(`${name}\n\n${overview}\n\n${advice}`, MAX_ABOUT_CHARS);
    },

    typical(path, text) {
      const articles = articlesFor(path);
      return rank(
        articles.filter(({ severity }) => severity >= MIN_SEVERITY),
        articles,
        (article) => article.codeWords,
        wordsOf(text),
      )
        .filter(({ score }) => score > 0)
        .slice(0, MAX_TYPICAL)
        .map(({ article }) => cut(`${article.title}: ${article.advice}`, MAX_TYPICAL_CHARS));
    },

    search(text) {
      // A model writes what it likes. Only plain words go on to the catalog, which makes its own query of them.
      const words = (text.match(/[\p{L}\p{N}][\p{L}\p{N}_-]{0,39}/gu) ?? []).slice(
        0,
        MAX_SEARCH_WORDS,
      );
      if (!catalog.search || words.length === 0) return [];
      try {
        return catalog
          .search(words.join(' '))
          .map(({ id, title, snippet }) => ({ id, title, snippet }));
      } catch {
        return [];
      }
    },

    read(id) {
      const article = catalog.article(id);
      return article && { title: article.title, markdown: article.markdown };
    },
  };
}

/** Articles that share rare words with a text come first. */
function rank(
  candidates: readonly Article[],
  all: readonly Article[],
  pick: (article: Article) => ReadonlySet<string>,
  wanted: ReadonlySet<string>,
): { article: Article; score: number }[] {
  const weight = new Map<string, number>();
  for (const word of wanted) {
    const uses = all.filter((article) => pick(article).has(word)).length;
    // A word in every article says nothing about any of them.
    if (uses > 0) weight.set(word, Math.log(all.length / uses));
  }
  return candidates
    .map((article) => {
      const words = pick(article);
      let score = 0;
      for (const [word, value] of weight) if (words.has(word)) score += value;
      // Long articles share more words by chance.
      return { article, score: score / Math.sqrt(1 + words.size) };
    })
    .sort((a, b) => b.score - a.score || (a.article.title < b.article.title ? -1 : 1));
}

function readArticles(catalog: Pick<Catalog, 'page' | 'article'>): Map<string, Article[]> {
  const found = new Map<string, Article[]>();
  for (let offset = 0; ; offset += PAGE) {
    const { documents, total } = catalog.page({ topicId: 'codeql', offset, limit: PAGE });
    for (const { id } of documents) {
      const language = CODEQL.exec(id)?.[1];
      const article = language && catalog.article(id);
      if (!article) continue;
      const { markdown } = article;
      // Without the language, which the file already tells.
      const title = article.title.replace(/ \([^()]+\)$/, '');
      const overview = section(markdown, 'Overview');
      const advice = section(markdown, 'Recommendation');
      if (!overview || !advice) continue;
      const list = found.get(language) ?? [];
      found.set(language, [
        ...list,
        {
          title,
          titleWords: wordsOf(title),
          cwes: new Set(markdown.match(/CWE-\d+/g)),
          severity: Number(/CVSS-style\) \| ([\d.]+)/.exec(markdown)?.[1] ?? 0),
          overview,
          advice,
          words: wordsOf(`${title} ${overview} ${advice}`),
          codeWords: wordsOf([...markdown.matchAll(/```\w*\n(.*?)```/gs)].join('\n')),
        },
      ]);
    }
    if (offset + PAGE >= total) return found;
  }
}

/** The text under a heading, up to the next one of its kind. */
function section(markdown: string, name: string): string {
  const start = markdown.indexOf(`\n## ${name}\n`);
  if (start === -1) return '';
  const text = markdown.slice(start + name.length + 5);
  const end = text.indexOf('\n## ');
  return (end === -1 ? text : text.slice(0, end))
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function wordsOf(text: string): Set<string> {
  return new Set((text.match(/[A-Za-z_]{3,40}/g) ?? []).map((word) => word.toLowerCase()));
}

function cut(text: string, limit: number): string {
  const tidy = text.trim();
  return tidy.length > limit ? `${tidy.slice(0, limit).trimEnd()}…` : tidy;
}
