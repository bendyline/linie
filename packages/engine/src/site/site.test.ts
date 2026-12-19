import { mkdtempSync, rmSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Engine } from '../engine.ts';
import { Downloader, type PageAnswer } from '../net/downloader.ts';
import { isUnexpected } from '../net/get-page.ts';
import { crawlSite } from './crawl.ts';
import { isOwner, proofFor } from './ownership.ts';
import { readCodeReferences, readReferences } from './page.ts';

interface Page {
  body?: string | Buffer;
  status?: number;
  headers?: Record<string, string | string[]>;
}

let scratch: string;
let server: Server;
let site: string;
let pages: Record<string, Page>;
let requests: { method: string; url: string; cookie: string | undefined }[];

const html = (body: string, headers: Page['headers'] = {}): Page => ({
  body,
  headers: { 'content-type': 'text/html', ...headers },
});
const script = (body: string): Page => ({ body, headers: { 'content-type': 'text/javascript' } });

beforeEach(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'linie-site-'));
  pages = {};
  requests = [];
  server = createServer((request, response) => {
    const { method = '', url = '' } = request;
    requests.push({ method, url, cookie: request.headers.cookie });
    const page = pages[url] ?? { status: 404, body: 'Not here' };
    response.writeHead(page.status ?? 200, page.headers);
    response.end(page.body);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(() => {
  server.closeAllConnections();
  server.close();
  rmSync(scratch, { recursive: true, force: true });
});

const asked = () => requests.map(({ url }) => url);
const crawl = (options = {}) => crawlSite(new Downloader(scratch), new URL(site), options);

describe('crawlSite', () => {
  it('collects what visitors get, and leaves anything that may act alone', async () => {
    pages = {
      '/': html(`
        <link rel="stylesheet" href="/style.css"><link rel="canonical" href="/canonical">
        <script src="app.js?v=1"></script><img src="/photo.png">
        <a href="/about">About</a> <a href='/logout'>Bye</a> <a href="/items/7/delete">Delete</a>
        <a href="/list?page=2">More</a> <a href="/private/x">Private</a>
        <a href="https://elsewhere.example/">Elsewhere</a> <a href="mailto:a@b.example">Mail</a>`),
      '/about': html('<a href="/">Home</a><a href="/missing">Missing</a>'),
      '/canonical': html(''),
      '/style.css': {
        body: '@import url(reset.css);',
        headers: { 'content-type': 'text/css' },
      },
      '/reset.css': { body: 'a{}', headers: { 'content-type': 'text/css' } },
      '/app.js?v=1': script(
        'import("./chunk.js"); get("/api/guess.json");\n//# sourceMappingURL=app.js.map',
      ),
      '/chunk.js': script('1'),
      '/app.js.map': { body: '{}', headers: { 'content-type': 'application/json' } },
      '/robots.txt': { body: 'User-agent: *\nDisallow: /private\nDisallow: /*.pdf$\n' },
    };
    const { files, omissions } = await crawl();
    expect(files.map((file) => file.path).sort()).toEqual([
      'about.html',
      'app.js',
      'app.js.map',
      'canonical.html',
      'chunk.js',
      'index.html',
      'reset.css',
      'style.css',
    ]);
    const left = omissions.map(({ path, reason }) => `${path.slice(site.length)} ${reason}`);
    expect(left.sort()).toEqual([
      '/items/7/delete not-requested',
      '/list?page=2 not-requested',
      '/logout not-requested',
      '/missing not-downloaded',
      '/photo.png not-requested',
      '/private/x not-requested',
    ]);
    expect(requests.every(({ method, cookie }) => method === 'GET' && !cookie)).toBe(true);
    for (const url of ['/logout', '/items/7/delete', '/list?page=2', '/private/x', '/photo.png']) {
      expect(asked()).not.toContain(url);
    }
  });

  it('keeps files apart that would get the same path', async () => {
    pages = {
      '/': html(
        '<script src="/a.js?v=1"></script><script src="/a.js?v=2"></script><a href="/a.js/b.js">',
      ),
      '/a.js?v=1': script('one'),
      '/a.js?v=2': script('two'),
      '/a.js/b.js': script('three'),
    };
    const { files } = await crawl();
    expect(files.map(({ path, answer }) => [path, answer.body.toString()]).slice(1)).toEqual([
      ['a.js', 'one'],
      ['2-a.js', 'two'],
      ['2-a.js_b.js', 'three'],
    ]);
  });

  it('never leaves the site, also when it is sent elsewhere', async () => {
    pages = {
      '/': html('<script src="/moved.js"></script>'),
      '/moved.js': { status: 302, headers: { location: 'https://elsewhere.example/x.js' } },
    };
    expect((await crawl()).files).toHaveLength(1);
    pages = { '/': { status: 301, headers: { location: 'https://www.elsewhere.example/' } } };
    await expect(crawl()).rejects.toThrow('leads to https://www.elsewhere.example');
    const downloader = new Downloader(scratch);
    const away = downloader.getPage(site, 'https://elsewhere.example/', { why: '', maxBytes: 1 });
    await expect(away).rejects.toThrow('may not leave');
  });

  it('ends when a site never does', async () => {
    server.removeAllListeners('request');
    server.on('request', ({ url = '' }, response) => {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(`<a href="${url}a/">More</a><a href="${url}b/">More</a>`);
    });
    const { files, omissions } = await crawl({ limits: { files: 10 } });
    expect(files).toHaveLength(10);
    expect(omissions).toContainEqual(
      expect.objectContaining({ detail: 'only the first 10 files are read' }),
    );
    // Everything is in memory until the end, and a slow site must not hold up the rest.
    expect((await crawl({ limits: { bytes: 100 } })).files.length).toBeLessThan(10);
    await expect(crawl({ limits: { minutes: 0 } })).rejects.toThrow('leads nowhere');
  });

  it('follows robots.txt with its exceptions and wildcards', async () => {
    const links = ['/a/x', '/a/ok', '/b.pdf', '/b.pdf.html', '/c/1/print'];
    pages = {
      '/': html(links.map((link) => `<a href="${link}">`).join('')),
      '/robots.txt': {
        body: `User-agent: other
Disallow: /
User-agent: *
Disallow: /a/ # all of it
Allow: /a/ok
Disallow: /*.pdf$
Disallow: /c/*/print`,
      },
    };
    await crawl();
    expect(asked()).toEqual(['/robots.txt', '/', '/a/ok', '/b.pdf.html']);
  });
});

describe('reading a page', () => {
  it.each([
    ['tags that never end', '<a href="'],
    ['attributes that never end', `<a ${'a="'.repeat(1000)}`],
    ['nested addresses', 'url(url('],
    ['quotes', '"/a.'],
    ['dots', `"/${'.'.repeat(300)}`],
  ])('is quick for %s', (_name, part) => {
    const hostile = part.repeat(Math.ceil(5_000_000 / part.length));
    const started = performance.now();
    readReferences(hostile, new URL('https://example.com'));
    readCodeReferences(hostile, new URL('https://example.com'));
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe('getPage', () => {
  const get = (path: string, options = {}) =>
    new Downloader(scratch).getPage(site, site + path, { why: 'Test', maxBytes: 1000, ...options });

  it('limits what it takes, compressed or not', async () => {
    const large = 'x'.repeat(100_000);
    pages = {
      '/plain': { body: large },
      '/packed': { body: gzipSync(large), headers: { 'content-encoding': 'gzip' } },
      '/small': { body: gzipSync('fine'), headers: { 'content-encoding': 'gzip' } },
    };
    await expect(get('/plain')).rejects.toThrow('larger than 1000 bytes');
    await expect(get('/packed')).rejects.toThrow('larger than 1000 bytes');
    expect((await get('/small')).body.toString()).toBe('fine');
    expect((await get('/plain', { startOnly: true })).body).toHaveLength(1000);
  });

  it('writes every request to the log', async () => {
    pages = { '/a': { body: 'ok' } };
    await get('/a');
    expect(new Downloader(scratch).history(1)).toMatchObject([
      { method: 'GET', url: `${site}/a`, why: 'Test', result: '200', bytes: 2 },
    ]);
  });

  it('does not let a public name lead into a private network', () => {
    for (const address of [
      '127.0.0.1',
      '10.1.2.3',
      '192.168.0.1',
      '169.254.169.254',
      '::1',
      'fd00::1',
      '::ffff:10.0.0.1',
    ]) {
      expect(isUnexpected('example.com', address), address).toBe(true);
    }
    expect(isUnexpected('example.com', '93.184.215.14')).toBe(false);
    expect(isUnexpected('example.com', '2606:2800:21f::1')).toBe(false);
    expect(isUnexpected('nas.local', '192.168.0.2')).toBe(false);
    expect(isUnexpected('localhost', '127.0.0.1')).toBe(false);
  });
});

describe('isOwner', () => {
  const url = new URL('https://shop.example/');
  /** A site that answers every address in the same way. */
  const answering = (body: string, status = 200) =>
    ({
      note: () => {},
      getPage: async (): Promise<PageAnswer> => ({
        status,
        headers: {},
        cookies: [],
        location: null,
        body: Buffer.from(body),
      }),
    }) as unknown as Downloader;
  const noRecords = async () => [];

  it('needs the proof for this site, in a file or in DNS', async () => {
    const proof = proofFor(scratch, 'shop.example');
    const check = (body: string, records: string[][] = []) =>
      isOwner(answering(body), scratch, url, undefined, async () => records);
    expect(await check(`${proof}\n`)).toBe(true);
    expect(await check('', [['other'], [proof.slice(0, 10), proof.slice(10)]])).toBe(true);
    expect(await check('<html>Welcome</html>')).toBe(false);
    expect(await check(proofFor(scratch, 'other.example'))).toBe(false);
    expect(await isOwner(answering(proof, 404), scratch, url, undefined, noRecords)).toBe(false);
  });
});

describe('a website', () => {
  let engine: Engine;
  beforeEach(() => {
    engine = new Engine({ home: join(scratch, 'home') });
  });
  afterEach(() => engine.close());

  const check = async () => {
    const corpus = engine.website(site);
    await engine.scan(corpus.id);
    return engine.result(corpus.id);
  };

  it('is checked for what it sends and what it exposes, and watched for changes', async () => {
    const key = `AKIA${'Q3EGRNXKMJLTSWYB'}`;
    pages = {
      '/': html(
        `<script src="https://cdn.example/lib.js"></script>
         <script src="https://cdn.example/safe.js" integrity="sha384-x"></script>
         <script src="/dist/app.js"></script><form action="http://127.0.0.1/send">`,
        { 'set-cookie': ['session=very-secret-value; Secure'], 'x-frame-options': 'DENY' },
      ),
      '/dist/app.js': script(`const key = "${key}";`),
      '/.env': { body: 'DB_PASSWORD=hunter2-but-longer\n' },
      '/backup.sql': { body: 'nothing to see' },
    };
    const first = await check();
    const rules = first.findings.map((finding) => `${finding.rule} ${finding.path}`);
    expect(rules).toContain('site/exposed-file .env');
    expect(rules).toContain('site/foreign-script index.html');
    expect(rules).toContain('site/unencrypted-form index.html');
    expect(rules).toContain('site/weak-cookie index.html');
    expect(rules).toContain('site/no-content-policy index.html');
    expect(rules.some((rule) => /^secret\/\S+ dist\/app\.js$/.test(rule))).toBe(true);
    expect(rules.filter((rule) => rule.startsWith('site/exposed-file'))).toHaveLength(1);
    expect(rules.filter((rule) => rule.startsWith('site/foreign-script'))).toHaveLength(1);
    expect(rules.join()).not.toContain('frameable');
    expect(first.findings.every((finding) => finding.place === 'source')).toBe(true);
    expect(first.askedForHidden).toBe(true);
    // Other people's secrets stay where they are.
    expect(JSON.stringify(first)).not.toMatch(/very-secret-value|hunter2/);

    expect((await check()).snapshot.id).toBe(first.snapshot.id);

    const { '/.env': _removed, ...rest } = pages;
    pages = rest;
    pages['/'] = { ...pages['/'], headers: { 'content-type': 'text/html' } };
    const second = await check();
    expect(second.snapshot.parentId).toBe(first.snapshot.id);
    expect(second.changes?.resolved.map(({ rule }) => rule)).toEqual(
      expect.arrayContaining(['site/exposed-file', 'site/weak-cookie']),
    );
    const added = second.findings.filter((finding) =>
      second.changes?.added.includes(finding.fingerprint),
    );
    expect(added.map(({ rule }) => rule)).toEqual(['site/frameable']);
    expect(engine.diff(second.corpus.id).changes.map(({ path }) => path)).toEqual(['answers.json']);
    expect(requests.every(({ method }) => method === 'GET')).toBe(true);
  });

  it('needs a usable address', () => {
    expect(engine.website('example.com').source).toEqual({
      kind: 'website',
      url: 'https://example.com/',
    });
    expect(engine.website('https://example.com/#top').name).toBe('example.com');
    for (const address of ['file:///etc/passwd', 'ftp://example.com', 'https://', '']) {
      expect(() => engine.website(address), address).toThrow('is not the address of a website');
    }
    expect(() => engine.website('https://me:secret@example.com')).toThrow('Leave the name');
  });
});
