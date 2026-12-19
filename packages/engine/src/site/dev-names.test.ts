import { mkdtempSync, rmSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Engine } from '../engine.ts';
import { leadsToThisComputer } from '../net/addresses.ts';
import { Downloader } from '../net/downloader.ts';
import { probeSite, proofInstructions } from './ownership.ts';

/** Stands in for the hosts file and DNS, which can send a name anywhere. */
const { hosts } = vi.hoisted(() => ({ hosts: new Map<string, string[]>() }));
vi.mock('node:dns', async (original) => ({
  ...(await original<typeof import('node:dns')>()),
  lookup: (host: string, _options: object, callback: (...answer: unknown[]) => void) => {
    const found = hosts.get(host);
    if (!found)
      return callback(Object.assign(new Error(`ENOTFOUND ${host}`), { code: 'ENOTFOUND' }));
    callback(
      null,
      found.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
    );
  },
}));
vi.mock('node:dns/promises', () => ({ resolveTxt: () => Promise.reject(new Error('ENOTFOUND')) }));

/** Reserved for documentation, so it is nobody's server. */
const SOMEONE_ELSE = '203.0.113.7';

let scratch: string;
let engine: Engine;
let server: Server;
let port: number;
let asked: string[];
let page: string;

beforeEach(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'linie-names-'));
  engine = new Engine({ home: join(scratch, 'home') });
  hosts.clear();
  asked = [];
  page = '<h1>Hello</h1>';
  server = createServer(({ url = '', headers }, response) => {
    asked.push(`${headers.host?.split(':')[0]}${url}`);
    const body = { '/': page, '/.env': 'SECRET_KEY=1', '/app.js': '1' }[url];
    const type = url === '/app.js' ? 'text/javascript' : 'text/html';
    response.writeHead(body ? 200 : 404, { 'content-type': type });
    response.end(body);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  port = (server.address() as AddressInfo).port;
});
afterEach(async () => {
  server.closeAllConnections();
  server.close();
  await engine.close();
  rmSync(scratch, { recursive: true, force: true });
});

const check = async (host: string) => {
  const corpus = engine.website(`http://${host}:${port}`);
  await engine.scan(corpus.id);
  return engine.result(corpus.id);
};
const isHere = (address: string) => leadsToThisComputer(new URL(address));

describe('a site on this computer', () => {
  it.each([
    ['localhost', {}],
    ['app.localhost', {}],
    ['myapp.test', { 'myapp.test': ['127.0.0.1'] }],
    // The name is reserved, so a hosts file cannot send it away.
    ['localhost', { localhost: [SOMEONE_ELSE] }],
    ['app.localhost', { 'app.localhost': [SOMEONE_ELSE] }],
  ])('needs no proof as %s with %j in the hosts file', async (host, names) => {
    for (const [name, addresses] of Object.entries(names)) hosts.set(name, addresses);
    const { askedForHidden, findings } = await check(host);
    expect(askedForHidden).toBe(true);
    expect(asked).toContain(`${host}/.env`);
    expect(asked.join()).not.toContain('/linie-');
    const rules = findings.map(({ rule }) => rule);
    expect(rules).toContain('site/exposed-file');
    // Nobody is on the way between a computer and itself.
    expect(rules).not.toContain('site/no-encryption');
    const site = new URL(`http://${host}`);
    expect(await proofInstructions(scratch, site)).toEqual([
      'A site on this computer needs no proof.',
    ]);
  });

  it('may load code from another name of this computer', async () => {
    hosts.set('myapp.test', ['127.0.0.1']);
    hosts.set('assets.myapp.test', ['::1', '127.0.0.1']);
    page = `<script src="http://assets.myapp.test:${port}/app.js"></script>`;
    await check('myapp.test');
    expect(asked).toContain('assets.myapp.test/app.js');
    expect(asked).not.toContain('assets.myapp.test/.env');
  });
});

describe('a name that only sounds local', () => {
  it('needs the proof when any of its addresses is elsewhere', async () => {
    hosts.set('copy.test', [SOMEONE_ELSE]);
    hosts.set('mixed.test', ['127.0.0.1', SOMEONE_ELSE]);
    hosts.set('nas.local', ['192.168.1.5']);
    for (const name of ['copy.test', 'mixed.test', 'nas.local', 'unknown.test']) {
      expect(await isHere(`http://${name}/`), name).toBe(false);
      expect((await proofInstructions(scratch, new URL(`http://${name}`))).join()).toContain(
        `_linie.${name}`,
      );
    }
    for (const address of ['http://192.168.1.5/', 'http://0.0.0.0/', 'http://localhost.example/']) {
      expect(await isHere(address), address).toBe(false);
    }
    for (const address of ['http://127.0.0.1/', 'http://127.1.2.3/', 'http://[::1]/']) {
      expect(await isHere(address), address).toBe(true);
    }
  });

  it('cannot lead elsewhere once the check has begun', async () => {
    const site = new URL(`http://myapp.test:${port}`);
    const downloader = new Downloader(scratch);
    hosts.set('myapp.test', ['127.0.0.1']);
    const options = { thisComputerOnly: await leadsToThisComputer(site) };
    expect(await probeSite(downloader, site, options)).toHaveLength(1);

    hosts.set('myapp.test', [SOMEONE_ELSE]);
    asked = [];
    server.closeAllConnections();
    expect(await probeSite(downloader, site, options)).toEqual([]);
    expect(asked).toEqual([]);
    expect(downloader.history(1)[0]?.result).toBe('it leads to another computer');
  });

  it('cannot be a public name', async () => {
    hosts.set('shop.example', ['127.0.0.1']);
    expect(await isHere('http://shop.example/')).toBe(false);
    await expect(check('shop.example')).rejects.toThrow('leads to a private network');
    expect(asked).toEqual([]);
  });
});

it('says why a site on this computer does not answer', async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  await expect(check('localhost')).rejects.toThrow(/Cannot read http:\S+: \S*ECONNREFUSED/);
});
