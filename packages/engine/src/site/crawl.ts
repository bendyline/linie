import { LinieError, type Omission } from '@bendyline/linie';
import { fileKind } from '../analyzers/file-kind.ts';
import type { Downloader, PageAnswer } from '../net/downloader.ts';
import { isSameOwner, readCodeReferences, readImports, readReferences } from './page.ts';

export interface CrawledFile {
  url: URL;
  path: string;
  answer: PageAnswer;
  /** From another server than the site itself. */
  isElsewhere: boolean;
}

export interface Crawl {
  files: CrawledFile[];
  omissions: Omission[];
}

export interface CrawlLimits {
  requests: number;
  /** Other servers that pages load code from. */
  servers: number;
  bytes: number;
  minutes: number;
}

export interface CrawlOptions {
  limits?: Partial<CrawlLimits> | undefined;
  signal?: AbortSignal | undefined;
  onProgress?: ((files: number) => void) | undefined;
}

/**
 * When to stop, however much more there is. At five requests a second, this
 * many take over three minutes. All files are in memory until the end.
 */
const LIMITS: CrawlLimits = { requests: 1000, servers: 30, bytes: 500_000_000, minutes: 30 };
/** The folder for files from other servers. */
export const OTHER_SERVERS = 'other-servers';
const MAX_FILE_BYTES = 10_000_000;
const MAX_ADDRESS_LENGTH = 2000;
/** Every address left out is listed, up to a number that people can still read. */
const MAX_OMISSIONS = 1000;
/**
 * A GET should change nothing, but on some sites it does. Links with names like
 * these are left alone.
 */
const RISKY =
  /(?:^|[/_.=&?-])(?:log-?out|sign-?out|log-?off|delete|remove|destroy|drop|reset|cancel|unsubscribe|deactivate|disable|approve|confirm|purge|clear|reboot|shutdown|uitloggen|afmelden|verwijder|abmelden|loeschen|deconnexion|supprimer)(?:$|[/_.=&?-])/i;
const STATIC = /\.(?:js|mjs|css|wasm|map|svg)$/i;
const MEDIA =
  /\.(?:png|jpe?g|gif|webp|avif|bmp|ico|woff2?|ttf|otf|eot|mp[34]|m4[av]|webm|ogg|wav|mov)$/i;

/**
 * How an address was found: a script or style that a page loads; something else
 * it shows, such as a frame; named in code, so it may not exist; or a link that
 * a visitor can follow.
 */
type Origin = 'part' | 'embed' | 'code' | 'link';

/**
 * Collect a site as a visitor's browser would get it, by following its own
 * links. From other servers it takes only the code that the site's pages load.
 */
export async function crawlSite(
  downloader: Downloader,
  start: URL,
  options: CrawlOptions = {},
): Promise<Crawl> {
  const { signal } = options;
  const limits = { ...LIMITS, ...options.limits };
  const deadline = Date.now() + limits.minutes * 60_000;
  let bytes = 0;
  let requests = 0;
  const servers = new Set<string>();
  const files: CrawledFile[] = [];
  const omissions: Omission[] = [];
  let unlisted = 0;
  const omit = (url: URL, reason: Omission['reason'], detail: string) => {
    if (omissions.length < MAX_OMISSIONS) omissions.push({ path: url.href, reason, detail });
    else unlisted += 1;
  };

  const mayVisit = await readRobots(downloader, start, signal);
  // Parts of a page come before other pages, because they matter most.
  const parts: { url: URL; from: Origin }[] = [];
  const links: { url: URL; from: Origin }[] = [{ url: start, from: 'link' }];
  const seen = new Set([start.href]);
  const enqueue = (url: URL, from: Origin) => {
    url.hash = '';
    // Linie visits as a stranger, also when a page offers it a name and password.
    url.username = '';
    url.password = '';
    const isElsewhere = url.origin !== start.origin;
    // A link to another site leads away from this one.
    if (isElsewhere && from === 'link') return;
    if (seen.has(url.href) || url.href.length > MAX_ADDRESS_LENGTH) return;
    seen.add(url.href);
    const skip = (why: string) => omit(url, 'not-requested', why);
    const isLoaded = !isElsewhere && (from === 'part' || from === 'embed');
    if (MEDIA.test(url.pathname)) skip('images, fonts and media are not read');
    else if (!isLoaded && !STATIC.test(url.pathname) && RISKY.test(url.pathname + url.search)) {
      skip('asking for it may change something');
    } else if (isElsewhere) {
      const why = whyNotFrom(url, from);
      if (why) skip(why);
      else parts.push({ url, from });
    } else if (from === 'link' && url.search) skip('links with parameters are not followed');
    else if (!mayVisit(url)) skip('robots.txt asks to leave it alone');
    else (from === 'link' ? links : parts).push({ url, from });
  };
  /** Other servers never agreed to a check, so Linie takes only what every visitor's browser does. */
  const whyNotFrom = (url: URL, from: Origin): string | null => {
    const isCode = from === 'part' || /\.(?:js|mjs|css|wasm)$/i.test(url.pathname);
    const isOwnMap = url.pathname.endsWith('.map') && isSameOwner(start, url);
    if (!isCode && !isOwnMap) return 'only scripts and styles are read from other servers';
    if (start.protocol === 'https:' && url.protocol === 'http:') {
      return 'browsers refuse to load it without encryption';
    }
    if (!servers.has(url.origin) && servers.size >= limits.servers) {
      return `only the first ${limits.servers} other servers are asked`;
    }
    servers.add(url.origin);
    return null;
  };

  for (let next = links.shift(); next; next = parts.shift() ?? links.shift()) {
    const { url, from } = next;
    const isStart = url === start;
    signal?.throwIfAborted();
    const enough =
      requests >= limits.requests
        ? `only the first ${limits.requests} addresses are asked for`
        : bytes >= limits.bytes
          ? `only the first ${limits.bytes / 1_000_000} MB are read`
          : Date.now() >= deadline
            ? `the site took more than ${limits.minutes} minutes`
            : null;
    if (enough) {
      omit(url, 'not-requested', enough);
      continue;
    }
    const isElsewhere = url.origin !== start.origin;
    const limit = { maxBytes: MAX_FILE_BYTES, signal };
    requests += 1;
    let answer: PageAnswer;
    try {
      answer = isElsewhere
        ? await downloader.getPart(start.origin, url.href, {
            ...limit,
            why: `Read code that ${start.host} loads from ${url.host}`,
          })
        : await downloader.getPage(start.origin, url.href, {
            ...limit,
            why: `Read ${start.host}`,
          });
    } catch (error) {
      signal?.throwIfAborted();
      const { message } = error as Error;
      if (isStart) throw new LinieError(`Cannot read ${start.href}: ${message}`);
      omit(url, 'not-downloaded', message);
      continue;
    }
    const { status, location } = answer;
    if (status >= 300 && status < 400 && location) {
      const target = URL.canParse(location, url.href) ? new URL(location, url.href) : null;
      if (isStart && target && target.origin !== start.origin) {
        throw new LinieError(
          `${start.href} leads to ${target.origin}. Check that address instead.`,
        );
      }
      if (target) enqueue(target, from);
      continue;
    }
    const type = answer.headers['content-type'] ?? '';
    // Many sites answer an address that does not exist with a page.
    if (from === 'code' && (status !== 200 || /html/i.test(type))) continue;
    if (status !== 200) {
      if (isStart) throw new LinieError(`${start.href} answered ${status}`);
      omit(url, 'not-downloaded', `the site answered ${status}`);
      continue;
    }
    if (isElsewhere && /html/i.test(type)) {
      omit(url, 'not-downloaded', 'it answered with a page instead of code');
      continue;
    }
    files.push({
      url,
      path: freePath(savedPath(url, type, isElsewhere), files),
      answer,
      isElsewhere,
    });
    bytes += answer.body.length;
    options.onProgress?.(files.length);

    const text = answer.body.toString('utf8');
    for (const target of readImports(text, type, url)) enqueue(target, 'part');
    if (/html/i.test(type)) {
      for (const { url: target, loaded, isCode } of readReferences(text, url)) {
        enqueue(target, isCode && loaded ? 'part' : loaded ? 'embed' : 'link');
      }
    } else if (/javascript|css/i.test(type)) {
      for (const target of readCodeReferences(text, url)) enqueue(target, 'code');
    }
  }
  if (files.length === 0) throw new LinieError(`${start.href} leads nowhere`);
  if (unlisted > 0) {
    omissions.push({
      path: start.origin,
      reason: 'not-requested',
      detail: `${unlisted} more addresses`,
    });
  }
  return { files, omissions };
}

/** Where a file goes in the snapshot. Parameters are left out, as they often change. */
function savedPath(url: URL, type: string, isElsewhere: boolean): string {
  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // Not valid, so it stays as it is.
  }
  const parts = path
    .split(/[/\\]/)
    .filter((part) => part !== '' && part !== '.' && part !== '..')
    .map((part) => part.slice(0, 150));
  if (path.endsWith('/') || parts.length === 0) parts.push('index.html');
  const name = parts.pop() as string;
  // The checks go by the name, and `react@18.2.0` or `gtag/js` do not say what they are.
  const isNamedScript = name.includes('.') && fileKind(name) === 'javascript';
  const extension =
    /javascript/i.test(type) && !isNamedScript
      ? '.js'
      : /css/i.test(type) && !/\.css$/i.test(name)
        ? '.css'
        : /\.[a-z0-9]{1,8}$/i.test(name)
          ? ''
          : '.html';
  const folder = isElsewhere ? [OTHER_SERVERS, url.host.replace(':', '_')] : [];
  return [...folder, ...parts, name + extension].join('/');
}

/**
 * A path no other file has. On a site, `/a.js` and `/a.js/b.js` can both exist,
 * and so can `/a?x=1` and `/a?x=2`. None of them may hide another.
 */
export function freePath(wanted: string, files: readonly { path: string }[]): string {
  const isTaken = (path: string) =>
    files.some(
      (file) =>
        file.path === path || file.path.startsWith(`${path}/`) || path.startsWith(`${file.path}/`),
    );
  let path = wanted;
  for (let n = 2; isTaken(path); n++) path = `${n}-${wanted.replaceAll('/', '_')}`;
  return path;
}

/** The rules for every robot. Linie follows them, whoever owns the site. */
async function readRobots(
  downloader: Downloader,
  start: URL,
  signal: AbortSignal | undefined,
): Promise<(url: URL) => boolean> {
  let text = '';
  try {
    const url = new URL('/robots.txt', start);
    const options = { why: `Read ${start.host}`, maxBytes: 500_000, signal };
    const answer = await downloader.getPage(start.origin, url.href, options);
    if (answer.status === 200) text = answer.body.toString('utf8');
  } catch {
    signal?.throwIfAborted();
  }
  const rules: { allow: boolean; path: string }[] = [];
  let applies = false;
  let inAgents = false;
  for (const line of text.split(/\r?\n/).slice(0, 5000)) {
    const [, key = '', value = ''] = /^\s*([\w-]+)\s*:([^#]*)/.exec(line) ?? [];
    const name = key.toLowerCase();
    const path = value.trim();
    if (name === 'user-agent') {
      const isMine = ['*', 'linie'].includes(path.toLowerCase());
      applies = inAgents ? applies || isMine : isMine;
      inAgents = true;
      continue;
    }
    if (name) inAgents = false;
    if (applies && path && (name === 'allow' || name === 'disallow')) {
      rules.push({ allow: name === 'allow', path });
    }
  }
  // The longest matching rule decides.
  rules.sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow));
  return (url) =>
    rules.find((rule) => matches(rule.path, url.pathname + url.search))?.allow ?? true;
}

/** `*` stands for anything and a final `$` for the end. Not a RegExp, as the site wrote it. */
function matches(rule: string, path: string): boolean {
  const toEnd = rule.endsWith('$');
  const [first = '', ...rest] = (toEnd ? rule.slice(0, -1) : rule).split('*');
  if (!path.startsWith(first)) return false;
  let at = first.length;
  for (const part of rest) {
    const found = path.indexOf(part, at);
    if (found === -1) return false;
    at = found + part.length;
  }
  if (!toEnd) return true;
  const last = rest.at(-1);
  return last === undefined ? at === path.length : path.endsWith(last);
}
