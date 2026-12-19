/**
 * Finds addresses in HTML, CSS and JavaScript without running any of it. It
 * reads tags with simple patterns: missing an odd one is fine, and a hostile
 * page has no parser to attack.
 */

export interface PageTag {
  name: string;
  attributes: Record<string, string>;
}

const TAG = /<([a-z][a-z0-9]{0,15})\b([^<>]{0,4000})>/gi;
const ATTRIBUTE =
  /([a-z][a-z0-9-]{0,30})\s{0,5}=\s{0,5}(?:"([^"]{0,3000})"|'([^']{0,3000})'|([^\s"'>]{1,3000}))/gi;
const ENTITIES: Record<string, string> = { amp: '&', quot: '"', lt: '<', gt: '>', '#39': "'" };

export function readTags(html: string): PageTag[] {
  return [...html.matchAll(TAG)].map(([, name = '', rest = '']) => ({
    name: name.toLowerCase(),
    attributes: Object.fromEntries(
      [...rest.matchAll(ATTRIBUTE)].map(([, key = '', double, single, bare]) => [
        key.toLowerCase(),
        (double ?? single ?? bare ?? '').replace(
          /&(amp|quot|lt|gt|#39);/g,
          (_all, entity: string) => ENTITIES[entity] ?? '',
        ),
      ]),
    ),
  }));
}

/** Tags whose address the browser loads by itself, as opposed to links people click. */
const LOADED: Record<string, string> = {
  script: 'src',
  link: 'href',
  img: 'src',
  iframe: 'src',
  source: 'src',
  video: 'src',
  audio: 'src',
  embed: 'src',
  object: 'data',
};
const PASSIVE_LINKS =
  /\b(?:canonical|alternate|author|license|me|next|prev|dns-prefetch|preconnect)\b/i;

export interface Reference {
  tag: PageTag;
  url: URL;
  /** Loaded with the page, so it is part of the site as a visitor gets it. */
  loaded: boolean;
  /** A script or style sheet, which can do whatever the page can. */
  isCode: boolean;
}

export function readReferences(html: string, base: URL): Reference[] {
  const tags = readTags(html);
  const baseTag = tags.find((tag) => tag.name === 'base')?.attributes.href;
  const from = baseTag && URL.canParse(baseTag, base.href) ? new URL(baseTag, base) : base;
  return tags.flatMap((tag): Reference[] => {
    const attribute = LOADED[tag.name] ?? (tag.name === 'a' ? 'href' : undefined);
    const address = attribute && tag.attributes[attribute];
    if (!address || !URL.canParse(address, from.href)) return [];
    const url = new URL(address, from);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return [];
    const loaded =
      tag.name !== 'a' && !(tag.name === 'link' && PASSIVE_LINKS.test(tag.attributes.rel ?? ''));
    return [{ tag, url, loaded, isCode: isCode(tag) }];
  });
}

function isCode({ name, attributes }: PageTag): boolean {
  if (name === 'script') return true;
  if (name !== 'link') return false;
  const rel = attributes.rel ?? '';
  return (
    /\b(?:stylesheet|modulepreload)\b/i.test(rel) ||
    (/\b(?:preload|prefetch)\b/i.test(rel) && /^(?:script|style)$/i.test(attributes.as ?? ''))
  );
}

/** `static.example.com` belongs with `example.com` and `www.example.com`. */
export function isSameOwner(page: URL, other: URL): boolean {
  const domain = page.hostname.replace(/^www\./, '');
  return other.hostname === domain || other.hostname.endsWith(`.${domain}`);
}

/** The scripts or styles that are written in a page itself. */
function readInline(html: string, tag: 'script' | 'style'): string {
  const open = new RegExp(`<${tag}\\b[^<>]{0,4000}>`, 'gi');
  const close = new RegExp(`</${tag}`, 'gi');
  const found: string[] = [];
  while (open.exec(html)) {
    close.lastIndex = open.lastIndex;
    const end = close.exec(html);
    if (!end) break;
    found.push(html.slice(open.lastIndex, end.index));
    open.lastIndex = close.lastIndex;
  }
  return found.join('\n');
}

/** Other files that code imports by address, so that a browser loads them with it. */
export function readImports(content: string, type: string, base: URL): URL[] {
  const isPage = /html/i.test(type);
  const script = isPage ? readInline(content, 'script') : /javascript/i.test(type) ? content : '';
  const style = isPage ? readInline(content, 'style') : /css/i.test(type) ? content : '';
  const addresses = [
    ...script.matchAll(/\b(?:from|import)\s{0,5}\(?\s{0,5}["'](https?:\/\/[^"'\s\\]{1,1000})["']/g),
    ...style.matchAll(/@import\s{1,5}(?:url\(\s{0,5})?["']?([^"'()\s;]{1,1000})/g),
  ].map((match) => match[1] as string);
  return [...new Set(addresses)].flatMap((address) => {
    const url = URL.canParse(address, base.href) ? new URL(address, base) : null;
    return url && /^https?:$/.test(url.protocol) ? [url] : [];
  });
}

/** Files that scripts and style sheets refer to by a path of their own. */
export function readCodeReferences(code: string, base: URL): URL[] {
  const paths = [
    ...code.matchAll(/["'`]((?:\.{1,2})?\/[\w./@-]{1,200}\.(?:js|mjs|css|json|wasm))["'`]/g),
    ...code.matchAll(/url\(\s{0,5}["']?([^"'()\s]{1,300}\.(?:css|js|svg))["']?\s{0,5}\)/g),
    ...code.matchAll(/[#@]\s?sourceMappingURL=([\w./@%-]{1,300}\.map)\b/g),
  ].map((match) => match[1] as string);
  return [...new Set(paths)].flatMap((path) =>
    URL.canParse(path, base.href) ? [new URL(path, base)] : [],
  );
}
