import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyzeContent } from '../analyzers/analyze-content.ts';
import { Engine } from '../engine.ts';
import { isUnexpected } from '../net/addresses.ts';
import { Downloader, type PageAnswer } from '../net/downloader.ts';
import { cpuMsOf } from '../test-cpu.ts';
import { crawlSite } from './crawl.ts';
import { isOwner, proofFor } from './ownership.ts';
import { readCodeReferences, readImports, readReferences } from './page.ts';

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

  it('does not follow the site itself to another, or into a private network', async () => {
    pages = {
      '/': html('<script src="/moved.js"></script>'),
      '/moved.js': { status: 302, headers: { location: 'http://10.0.0.1/x.js' } },
    };
    const { files, omissions } = await crawl();
    expect(files).toHaveLength(1);
    expect(omissions).toEqual([
      {
        path: 'http://10.0.0.1/x.js',
        reason: 'not-downloaded',
        detail: 'it leads to a private network',
      },
    ]);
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
    const { files, omissions } = await crawl({ limits: { requests: 10 } });
    expect(files).toHaveLength(10);
    expect(omissions).toContainEqual(
      expect.objectContaining({ detail: 'only the first 10 addresses are asked for' }),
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

describe('code from other servers', () => {
  const asks: string[] = [];
  /** The whole internet, for a crawl that must not touch the real one. */
  const crawlWeb = async (web: Record<string, Page>, options = {}) => {
    asks.length = 0;
    const answer = async (address: string): Promise<PageAnswer> => {
      asks.push(address);
      const { body = 'Not here', status = 200, headers = {} } = web[address] ?? { status: 404 };
      const type = String(headers['content-type'] ?? 'text/plain');
      const location = headers.location ? String(headers.location) : null;
      return {
        status,
        headers: { 'content-type': type },
        cookies: [],
        location,
        body: Buffer.from(body),
      };
    };
    const downloader = {
      getPage: (site: string, address: string) => {
        if (new URL(address).origin !== site) throw new Error(`${address} is not on the site`);
        return answer(address);
      },
      getPart: (_site: string, address: string) => answer(address),
    } as unknown as Downloader;
    return crawlSite(downloader, new URL('https://foo.example/'), options);
  };
  const css = (body: string): Page => ({ body, headers: { 'content-type': 'text/css' } });
  const elsewhere = () => asks.filter((address) => !address.startsWith('https://foo.example/'));

  it('is read like a browser does, with what it loads in turn', async () => {
    const { files, omissions } = await crawlWeb({
      'https://foo.example/': html(`
        <script src="https://cdn.example/react@18.2.0"></script>
        <script src="//tags.example/gtag/js?id=G-1"></script>
        <link rel="stylesheet" href="https://fonts.example/css2?family=A">
        <link rel="icon" href="https://cdn.example/icon">
        <img src="https://cdn.example/photo.png"><iframe src="https://video.example/embed/1"></iframe>
        <script type="module">import x from 'https://modules.example/x'; x();</script>
        <p>import y from 'https://modules.example/only-text'</p>
        <a href="https://partner.example/">Partner</a>`),
      'https://cdn.example/react@18.2.0': script(
        'import("./chunk.js")\n//# sourceMappingURL=r.map',
      ),
      'https://cdn.example/chunk.js': script('1'),
      'https://tags.example/gtag/js?id=G-1': script('2'),
      'https://fonts.example/css2?family=A': css('@import "https://fonts.example/more.css";'),
      'https://fonts.example/more.css': css('a{}'),
      'https://modules.example/x': {
        status: 302,
        headers: { location: 'https://modules.example/x@1/index.mjs' },
      },
      'https://modules.example/x@1/index.mjs': script('3'),
    });
    expect(files.map((file) => file.path).sort()).toEqual([
      'index.html',
      'other-servers/cdn.example/chunk.js',
      'other-servers/cdn.example/react@18.2.0.js',
      'other-servers/fonts.example/css2.css',
      'other-servers/fonts.example/more.css',
      'other-servers/modules.example/x@1/index.mjs',
      'other-servers/tags.example/gtag/js.js',
    ]);
    // Nothing that a visitor's browser would not ask for, so also no robots.txt.
    expect(elsewhere().sort()).toEqual([
      'https://cdn.example/chunk.js',
      'https://cdn.example/react@18.2.0',
      'https://fonts.example/css2?family=A',
      'https://fonts.example/more.css',
      'https://modules.example/x',
      'https://modules.example/x@1/index.mjs',
      'https://tags.example/gtag/js?id=G-1',
    ]);
    expect(omissions.map(({ path }) => path).sort()).toEqual([
      'https://cdn.example/icon',
      'https://cdn.example/photo.png',
      'https://cdn.example/r.map',
      'https://video.example/embed/1',
    ]);
  });

  it('is left alone when asking could do harm or makes no sense', async () => {
    const { files, omissions } = await crawlWeb({
      'https://foo.example/': html(`
        <script src="https://victim.example/api?action=delete"></script>
        <script src="http://cdn.example/plain.js"></script>
        <script src="https://me:secret@cdn.example/error.js"></script>`),
      'https://cdn.example/error.js': html(
        '<h1>Sorry</h1><script src="https://more.example/a.js">',
      ),
    });
    expect(files).toHaveLength(1);
    expect(elsewhere()).toEqual(['https://cdn.example/error.js']);
    expect(Object.fromEntries(omissions.map(({ path, detail }) => [path, detail]))).toEqual({
      'https://victim.example/api?action=delete': 'asking for it may change something',
      'http://cdn.example/plain.js': 'browsers refuse to load it without encryption',
      'https://cdn.example/error.js': 'it answered with a page instead of code',
    });
  });

  it('cannot be used to flood others', async () => {
    const tags = (count: number, address: (n: number) => string) =>
      html(
        Array.from({ length: count }, (_, n) => `<script src="${address(n)}"></script>`).join(''),
      );
    await crawlWeb({ 'https://foo.example/': tags(100, (n) => `https://s${n}.example/a.js`) });
    expect(elsewhere()).toHaveLength(30);
    // Answers that fail count too.
    const same = tags(100, (n) => `https://victim.example/${n}.js`);
    await crawlWeb({ 'https://foo.example/': same }, { limits: { requests: 20 } });
    expect(elsewhere()).toHaveLength(19);
  });

  it('never comes from a private network, however the address is written', async () => {
    const downloader = new Downloader(scratch);
    const part = (from: string, address: string) =>
      downloader.getPart(from, address, { why: 'Test', maxBytes: 1000 });
    for (const address of [
      'http://127.0.0.1/a.js',
      'http://2130706433/a.js',
      'http://0x7f.1/a.js',
      'http://[::1]/a.js',
      'http://[::ffff:192.168.0.1]/a.js',
      'http://169.254.169.254/latest/meta-data',
      'http://localhost/a.js',
    ]) {
      await expect(part('https://foo.example', address), address).rejects.toThrow(
        'it leads to a private network',
      );
    }
    pages = { '/a.js': script('1') };
    await expect(part('https://foo.example', `${site}/a.js`)).rejects.toThrow('unusual port');
    expect(requests).toEqual([]);
    // A site under development often has a second server for its scripts.
    expect((await part('http://localhost:3000', `${site}/a.js`)).body.toString()).toBe('1');
  });
});

describe('reading a page', () => {
  it.each([
    ['tags that never end', '<a href="'],
    ['attributes that never end', `<a ${'a="'.repeat(1000)}`],
    ['nested addresses', 'url(url('],
    ['quotes', '"/a.'],
    ['scripts that never end', '<script>'],
    ['imports that never end', 'import "https://a'],
    ['style imports that never end', '@import url('],
    ['dots', `"/${'.'.repeat(300)}`],
  ])('is quick for %s', (_name, part) => {
    const hostile = part.repeat(Math.ceil(5_000_000 / part.length));
    const spent = cpuMsOf(() => {
      readReferences(hostile, new URL('https://example.com'));
      readCodeReferences(hostile, new URL('https://example.com'));
      for (const type of ['text/html', 'text/css', 'text/javascript']) {
        readImports(hostile, type, new URL('https://example.com'));
      }
    });
    expect(spent).toBeLessThan(5000);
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
  const url = new URL('https://shop.example/some/page');
  const mine = () => proofFor(scratch, 'shop.example');
  /** A site with these files, or one that answers every address in the same way. */
  const check = (files: Record<string, string | Buffer> | string, records: string[][] = []) => {
    const downloader = {
      note: () => {},
      getPage: async (_site: string, address: string): Promise<PageAnswer> => {
        const body = typeof files === 'string' ? files : files[address];
        return {
          status: body === undefined ? 404 : 200,
          headers: {},
          cookies: [],
          location: null,
          // Wrong answers must not count, whatever they say.
          body: Buffer.from(body ?? mine()),
        };
      },
    } as unknown as Downloader;
    return isOwner(downloader, scratch, url, undefined, async () => records);
  };
  const at = (name: string) => `https://shop.example/${name}.txt`;

  it('accepts a file in the root folder that is named after the code and contains it', async () => {
    expect(mine()).toMatch(/^linie-[0-9a-f]{40}$/);
    expect(await check({ [at(mine())]: `${mine()}\r\n` })).toBe(true);
    // As Windows PowerShell and older versions of Notepad save it.
    const utf16 = Buffer.from(`\ufeff${mine()}\r\n`, 'utf16le');
    expect(await check({ [at(mine())]: utf16 })).toBe(true);
    expect(await check({ [at(mine())]: `\ufeff${mine()}` })).toBe(true);
  });

  it('needs the right name and the right text', async () => {
    expect(await check({})).toBe(false);
    expect(await check({ [at(mine())]: '' })).toBe(false);
    expect(await check({ [at('linie-verification')]: mine() })).toBe(false);
    expect(await check({ [`https://shop.example/some/${mine()}.txt`]: mine() })).toBe(false);
    expect(await check('<html>Welcome</html>')).toBe(false);
  });

  it('finds its own file among those of other sites and other copies of Linie', async () => {
    const otherHome = join(scratch, 'other');
    mkdirSync(otherHome);
    const others = [proofFor(scratch, 'staging.shop.example'), proofFor(otherHome, 'shop.example')];
    expect(new Set([mine(), ...others]).size).toBe(3);
    const files = Object.fromEntries(others.map((code) => [at(code), code]));
    expect(await check(files)).toBe(false);
    expect(await check({ ...files, [at(mine())]: mine() })).toBe(true);
  });

  it('accepts the code in DNS', async () => {
    const parts = [mine().slice(0, 10), mine().slice(10)];
    expect(await check({}, [['other'], parts])).toBe(true);
    expect(await check({}, [['other'], [proofFor(scratch, 'other.example')]])).toBe(false);
  });

  it('can be moved to another computer with its key, but never works with a damaged one', () => {
    const code = mine();
    const key = readFileSync(join(scratch, 'site-key'), 'utf8');
    writeFileSync(join(scratch, 'site-key'), `${key}\n`);
    expect(mine()).toBe(code);
    for (const damaged of ['', 'short', `${key}00`]) {
      writeFileSync(join(scratch, 'site-key'), damaged);
      expect(mine, damaged).toThrow('is damaged');
      expect(readFileSync(join(scratch, 'site-key'), 'utf8')).toBe(damaged);
    }
  });

  it('has a code that does not look like a secret to the built-in checks', () => {
    const { findings } = analyzeContent(Buffer.from(mine()), 'text') as { findings: unknown[] };
    expect(findings).toEqual([]);
  });
});

describe('a website', () => {
  let engine: Engine;
  const closing: (() => void)[] = [];
  beforeEach(() => {
    engine = new Engine({ home: join(scratch, 'home') });
  });
  afterEach(async () => {
    for (const close of closing.splice(0)) close();
    await engine.close();
  });

  const check = async () => {
    const corpus = engine.website(site);
    await engine.scan(corpus.id);
    return engine.result(corpus.id);
  };

  it('is checked for what it sends and what it exposes, and watched for changes', async () => {
    const key = `AKIA${'Q3EGRNXKMJLTSWYB'}`;
    const cdnRequests: string[] = [];
    let library = 'eval(input);';
    const cdnServer = createServer(({ url = '', headers }, response) => {
      cdnRequests.push(`${url} ${headers.cookie ?? ''}${headers.referer ?? ''}`.trim());
      const isLibrary = url.endsWith('.js');
      response.writeHead(isLibrary || url === '/.env' ? 200 : 404, {
        'content-type': 'text/javascript',
        'set-cookie': 'cdn=1',
      });
      response.end(isLibrary ? library : 'DB_PASSWORD=of-someone-else');
    });
    await new Promise<void>((done) => cdnServer.listen(0, '127.0.0.1', done));
    closing.push(() => cdnServer.close());
    const cdn = `http://localhost:${(cdnServer.address() as AddressInfo).port}`;
    pages = {
      '/': html(
        `<script src="${cdn}/lib.js"></script>
         <script src="${cdn}/safe.js" integrity="sha384-x"></script>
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
    const places = new Map(first.findings.map(({ path, place }) => [path, place]));
    const libraryPath = `other-servers/${cdn.slice(7).replace(':', '_')}/lib.js`;
    expect(places.get('dist/app.js')).toBe('source');
    // Others have to fix the weak spots in their code.
    expect(places.get(libraryPath)).toBe('vendored');
    expect(JSON.stringify(first.findings)).not.toContain('cdn lacks');
    expect(first.askedForHidden).toBe(true);
    // The proof is for this site only. Others are asked for nothing but the code it loads.
    expect(requests.map(({ url }) => url)).toContain('/.env');
    expect(cdnRequests.sort()).toEqual(['/lib.js', '/safe.js']);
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

    // Someone changes the library. The site itself stays the same.
    library = 'eval(atob(x));';
    const third = await check();
    expect(engine.diff(third.corpus.id).changes.map(({ path }) => path)).toEqual(
      expect.arrayContaining([libraryPath]),
    );
    const worst = third.findings.find(
      ({ rule, path }) => rule === 'code/run-decoded-text' && path === libraryPath,
    );
    expect(worst?.place).toBe('source');
    expect(third.changes?.added).toContain(worst?.fingerprint);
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
