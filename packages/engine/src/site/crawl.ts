import { LinieError, type Omission } from '@bendyline/linie';
import type { Downloader, PageAnswer } from '../net/downloader.ts';
import { readCodeReferences, readReferences } from './page.ts';

export interface CrawledFile {
  url: URL;
  path: string;
  answer: PageAnswer;
}

export interface Crawl {
  files: CrawledFile[];
  omissions: Omission[];
}

export interface CrawlLimits {
  files: number;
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
 * many files take over three minutes. All of them are in memory until the end.
 */
const LIMITS: CrawlLimits = { files: 1000, bytes: 500_000_000, minutes: 30 };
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
 * How an address was found: part of a page, so every visitor's browser asks for
 * it; named in code, so it may not exist; or a link that a visitor can follow.
 */
type Origin = 'part' | 'code' | 'link';

/** Collect a site as a visitor's browser would get it, by following its own links. */
export async function crawlSite(
  downloader: Downloader,
  start: URL,
  options: CrawlOptions = {},
): Promise<Crawl> {
  const { signal } = options;
  const limits = { ...LIMITS, ...options.limits };
  const deadline = Date.now() + limits.minutes * 60_000;
  let bytes = 0;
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
    if (url.origin !== start.origin || seen.has(url.href)) return;
    if (url.href.length > MAX_ADDRESS_LENGTH) return;
    seen.add(url.href);
    const skip = (why: string) => omit(url, 'not-requested', why);
    const isStatic = STATIC.test(url.pathname);
    if (MEDIA.test(url.pathname)) skip('images, fonts and media are not read');
    else if (from !== 'part' && !isStatic && RISKY.test(url.pathname + url.search)) {
      skip('asking for it may change something');
    } else if (from === 'link' && url.search) skip('links with parameters are not followed');
    else if (!mayVisit(url)) skip('robots.txt asks to leave it alone');
    else (from === 'link' ? links : parts).push({ url, from });
  };

  for (let next = links.shift(); next; next = parts.shift() ?? links.shift()) {
    const { url, from } = next;
    const isStart = url === start;
    signal?.throwIfAborted();
    const enough =
      files.length >= limits.files
        ? `only the first ${limits.files} files are read`
        : bytes >= limits.bytes
          ? `only the first ${limits.bytes / 1_000_000} MB are read`
          : Date.now() >= deadline
            ? `the site took more than ${limits.minutes} minutes`
            : null;
    if (enough) {
      omit(url, 'not-requested', enough);
      continue;
    }
    let answer: PageAnswer;
    try {
      answer = await downloader.getPage(start.origin, url.href, {
        why: `Read ${start.host}`,
        maxBytes: MAX_FILE_BYTES,
        signal,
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
    files.push({ url, path: freePath(savedPath(url), files), answer });
    bytes += answer.body.length;
    options.onProgress?.(files.length);

    const text = answer.body.toString('utf8');
    if (/html/i.test(type)) {
      for (const { url: target, loaded } of readReferences(text, url)) {
        enqueue(target, loaded ? 'part' : 'link');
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

/** Where a file from the site goes in the snapshot. Parameters are left out, as they often change. */
function savedPath(url: URL): string {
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
  const last = parts.length - 1;
  if (!/\.[a-z0-9]{1,8}$/i.test(parts[last] as string)) parts[last] += '.html';
  return parts.join('/');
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
