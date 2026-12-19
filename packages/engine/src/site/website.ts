import { hash } from 'node:crypto';
import type { Corpus, ScanProgress, Snapshot } from '@bendyline/linie';
import type { ContentStore } from '@bendyline/linie-store';
import { leadsToThisComputer } from '../net/addresses.ts';
import type { Downloader } from '../net/downloader.ts';
import type { Notes } from '../notes.ts';
import { type CrawledFile, crawlSite, freePath } from './crawl.ts';
import { isOwner, probeSite } from './ownership.ts';
import { checkSite } from './site-checks.ts';

/** Change it when a site would be read or judged differently. */
const VERSION = 'v2';

/** Parts of an answer that protect visitors, or say what the site runs on. */
const KEPT_HEADERS = [
  'content-type',
  'content-security-policy',
  'content-security-policy-report-only',
  'strict-transport-security',
  'x-frame-options',
  'x-content-type-options',
  'referrer-policy',
  'permissions-policy',
  'cross-origin-opener-policy',
  'cross-origin-embedder-policy',
  'cross-origin-resource-policy',
  'access-control-allow-origin',
  'access-control-allow-credentials',
  'server',
  'x-powered-by',
];

export interface WebsiteOptions {
  /** Linie's data directory, which holds the key for proofs of ownership. */
  home: string;
  downloader: Downloader;
  signal?: AbortSignal | undefined;
  onProgress?: ((progress: ScanProgress) => void) | undefined;
}

/** Record what a website sends to its visitors now. */
export async function snapshotWebsite(
  store: ContentStore,
  corpus: Corpus,
  { home, downloader, signal, onProgress }: WebsiteOptions,
): Promise<Snapshot> {
  if (corpus.source.kind !== 'website') throw new Error('Not a website');
  const start = new URL(corpus.source.url);
  const crawl = await crawlSite(downloader, start, {
    signal,
    onProgress: (done) => onProgress?.({ stage: 'downloading', done, total: null }),
  });
  const thisComputerOnly = await leadsToThisComputer(start);
  const askedForHidden = thisComputerOnly || (await isOwner(downloader, home, start, signal));
  const exposed = askedForHidden
    ? await probeSite(downloader, start, { signal, thisComputerOnly })
    : [];

  const notes: Notes = {
    findings: [...checkSite(crawl.files, thisComputerOnly), ...exposed],
    closed: [],
    askedForHidden,
  };
  const answers = {
    site: start.origin,
    askedForHidden,
    exposed: exposed.map(({ finding }) => finding.evidence),
    answers: Object.fromEntries(crawl.files.map((file) => [file.path, describeAnswer(file)])),
  };
  const files = [
    ...crawl.files.map(({ path, answer }) => ({ path, content: answer.body })),
    // In the snapshot, so that a header that changes shows up as a change too.
    {
      path: freePath('answers.json', crawl.files),
      content: Buffer.from(`${JSON.stringify(answers, null, 2)}\n`),
    },
  ];
  const content = files.map((file) => [file.path, hash('sha256', file.content)]);
  const id = `website:${VERSION}:${hash('sha256', JSON.stringify(content))}`;
  const { tree } = store.putArtifact(id, files, notes);
  return store.recordTree(corpus.id, tree, crawl.omissions).snapshot;
}

/** The lasting part of an answer. Dates and other things that always differ are left out. */
function describeAnswer({ url, answer, isElsewhere }: CrawledFile) {
  // What protects this site matters. How a CDN answers does not, and it differs each time.
  if (isElsewhere) return { url: url.href, 'content-type': answer.headers['content-type'] };
  const headers = KEPT_HEADERS.flatMap((name) => {
    const value = answer.headers[name];
    return value === undefined ? [] : [[name, value.replace(/'nonce-[^']{0,200}'/g, "'nonce-…'")]];
  });
  const cookies = answer.cookies.map((cookie) => {
    const [pair = '', ...attributes] = cookie.split(';');
    const lasting = attributes.filter((item) => !/^\s*(?:expires|max-age)\b/i.test(item));
    // The value could be a key to somebody's session.
    return [pair.split('=')[0], ...lasting].map((item) => item?.trim()).join('; ');
  });
  return {
    url: url.href,
    ...Object.fromEntries(headers),
    ...(cookies.length > 0 && { cookies: cookies.sort() }),
  };
}
