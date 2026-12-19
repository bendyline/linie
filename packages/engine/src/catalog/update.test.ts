import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractGezkVerified, generateKnowledgeSigningKeyPair } from '@bendyline/gezel-knowledge';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeCatalog } from '../../test/catalog-fixture.ts';
import { Downloader } from '../net/downloader.ts';
import { compareVersions, newestCopy } from './copies.ts';
import { CATALOG_KEYS, findUpdate, installUpdate } from './update.ts';

const ours = generateKnowledgeSigningKeyPair();
const theirs = generateKnowledgeSigningKeyPair();
const keys = [{ keyId: ours.keyId, publicKeyPem: ours.publicKeyPem }];
const STORAGE = 'https://release-assets.githubusercontent.com/file?pass=secret';

/** Catalogs that take a moment to build, so all tests share them. */
let built: string;
let home: string;
let downloads: string;

const archive = (name: string) => join(built, `${name}.gezk`);

beforeAll(async () => {
  built = await mkdtemp(join(tmpdir(), 'linie-built-'));
  const signKey = ours.privateKeyPem;
  await writeCatalog(archive('signed'), { version: '2.0.0', signKey });
  await writeCatalog(archive('unsigned'), { version: '2.0.0' });
  await writeCatalog(archive('theirs'), { version: '2.0.0', signKey: theirs.privateKeyPem });
  await writeCatalog(archive('other'), { version: '2.0.0', id: 'something-else', signKey });
  await writeCatalog(archive('old'), { version: '1.0.0', signKey });
  for (const name of ['signed', 'old']) {
    await extractGezkVerified(archive(name), join(built, name));
  }
});
afterAll(() => rm(built, { recursive: true, force: true, maxRetries: 5 }));

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'linie-update-'));
  downloads = join(home, 'catalogs', 'security');
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(home, { recursive: true, force: true, maxRetries: 5 });
});

/** GitHub, with one file. */
const github = (file: Uint8Array, location = STORAGE) =>
  new Downloader(home, (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('https://github.com/')) {
      expect(init?.redirect).toBe('manual');
      return new Response(null, { status: 302, headers: { location } });
    }
    expect(url).toBe(STORAGE);
    return new Response(file as Uint8Array<ArrayBuffer>);
  }) as typeof fetch);

const install = async (file: Uint8Array, options: object = {}) =>
  installUpdate(github(file), { version: '2.0.0', bytes: file.length }, downloads, {
    keys,
    ...options,
  });

describe('installing an update', () => {
  it('keeps a catalog that Bendyline signed, and nothing else', async () => {
    const file = await readFile(archive('signed'));
    const onProgress = vi.fn();
    await install(file, { onProgress });
    expect(await readdir(downloads)).toEqual(['2.0.0']);
    expect(onProgress).toHaveBeenLastCalledWith(file.length, file.length);

    const copy = newestCopy(join(home, 'nothing'), downloads);
    expect(copy).toMatchObject({ version: '2.0.0', documents: 2, isUpdate: true });
    expect(copy?.catalog.article('cwe-95')?.title).toBe('CWE-95: Eval Injection');
    copy?.catalog.close();

    const log = new Downloader(home).history(5);
    expect(log.map(({ url }) => url)).toEqual([
      'https://github.com/bendyline/knowledge/releases/download/bendyline-security-reference-v2.0.0/bendyline-security-reference-2.0.0.gezk',
      'https://release-assets.githubusercontent.com/file',
    ]);
  });

  it.each([
    ['unsigned', /not from Bendyline.*unsigned/],
    ['theirs', /not from Bendyline.*unknown-key/],
    ['other', /something else than it says/],
    ['old', /something else than it says/],
  ])('refuses one that is %s', async (name, message) => {
    await expect(install(await readFile(archive(name)))).rejects.toThrow(message);
    expect(await readdir(downloads)).toEqual([]);
  });

  it('refuses one that was changed after it was signed', async () => {
    const file = await readFile(archive('signed'));
    const changed = Buffer.from(file);
    const at = changed.indexOf('Never pass it');
    expect(at).toBeGreaterThan(0);
    changed.write('Always pass', at);
    await expect(install(changed)).rejects.toThrow();
    const relabeled = Buffer.from(
      file.toString('latin1').replace('2026-01-01', '2026-01-02'),
      'latin1',
    );
    await expect(install(relabeled)).rejects.toThrow();
    expect(await readdir(downloads)).toEqual([]);
  });

  it('keeps the copy it has when an update fails', async () => {
    await cp(join(built, 'old'), join(downloads, '1.0.0'), { recursive: true });
    await expect(install(await readFile(archive('theirs')))).rejects.toThrow();
    const copy = newestCopy(join(home, 'nothing'), downloads);
    expect(copy?.version).toBe('1.0.0');
    copy?.catalog.close();
  });

  it('follows GitHub only to its own storage', async () => {
    const file = await readFile(archive('signed'));
    const version = { version: '2.0.0', bytes: file.length };
    for (const location of [
      'https://evil.example/file',
      'http://release-assets.githubusercontent.com/',
    ]) {
      await expect(
        installUpdate(github(file, location), version, downloads, { keys }),
      ).rejects.toThrow(/which Linie does not use/);
    }
    await expect(
      github(file).getFile('https://evil.example/', join(home, 'x'), { why: '', maxBytes: 1 }),
    ).rejects.toThrow(/may not connect/);
    await expect(
      github(file).getFile('https://github.com/a', join(home, 'x'), { why: '', maxBytes: 10 }),
    ).rejects.toThrow(/too large/);
  });

  it('can be stopped', async () => {
    const stop = new AbortController();
    const onProgress = () => stop.abort();
    await expect(
      install(await readFile(archive('signed')), { signal: stop.signal, onProgress }),
    ).rejects.toThrow();
    expect(await readdir(downloads)).toEqual([]);
  });
});

describe('looking for an update', () => {
  const release = (version: string, change: object = {}) => ({
    tag_name: `bendyline-security-reference-v${version}`,
    draft: false,
    prerelease: false,
    assets: [{ name: `bendyline-security-reference-${version}.gezk`, size: 5 }],
    ...change,
  });
  const look = (releases: unknown, current: string | null) =>
    findUpdate(
      new Downloader(home, (async (url: string) => {
        expect(url).toMatch(/^https:\/\/api\.github\.com\/repos\/bendyline\/knowledge\/releases/);
        return new Response(JSON.stringify(releases));
      }) as typeof fetch),
      current,
    );

  it('finds the newest release, by number and not by date', async () => {
    const releases = [
      release('2026.12.9'),
      release('2026.12.10'),
      release('2026.2.30'),
      release('2027.1.1', { draft: true }),
      release('2027.1.2', { prerelease: true }),
      release('2027.1.3', { assets: [] }),
      release('9.9.9', { tag_name: 'bendyline-how-to-books-v9999.1.1' }),
      release('../../2028.1.1'),
    ];
    expect(await look(releases, '2026.12.9')).toEqual({ version: '2026.12.10', bytes: 5 });
    expect(await look(releases, null)).toMatchObject({ version: '2026.12.10' });
    expect(await look(releases, '2026.12.10')).toBeNull();
    expect(await look([], null)).toBeNull();
    await expect(look({ message: 'no' }, null)).rejects.toThrow();
  });
});

describe('choosing a copy', () => {
  const put = (name: string, folder: string) => cp(join(built, name), folder, { recursive: true });

  it('takes a download only while it is newer than what came with the app', async () => {
    const packed = join(home, 'packed');
    await put('old', packed);
    await put('signed', join(downloads, '2.0.0'));
    const updated = newestCopy(packed, downloads);
    expect(updated).toMatchObject({ version: '2.0.0', isUpdate: true });
    updated?.catalog.close();

    // Then a newer Linie brings the same version, or a newer one.
    await rm(packed, { recursive: true });
    await put('signed', packed);
    const own = newestCopy(packed, downloads);
    expect(own).toMatchObject({ version: '2.0.0', isUpdate: false });
    own?.catalog.close();
    expect(existsSync(join(downloads, '2.0.0'))).toBe(false);
  });

  it('falls back when the newest copy is damaged', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const packed = join(home, 'packed');
    await put('old', packed);
    const folder = join(downloads, '2.0.0');
    await put('signed', folder);
    await writeFile(join(folder, 'index', 'router.db'), 'not a database');
    const copy = newestCopy(packed, downloads);
    expect(copy).toMatchObject({ version: '1.0.0', isUpdate: false });
    copy?.catalog.close();
  });

  it('is fine without any, and with folders that are something else', async () => {
    expect(newestCopy(join(home, 'none'), downloads)).toBeNull();
    await writeFile(join(home, 'manifest.json'), '{"id":"linie-help"}');
    expect(newestCopy(home, downloads)).toBeNull();
  });
});

it('compares versions as numbers', () => {
  expect(['2026.12.10', '2026.2.1', '2026.12.9'].sort(compareVersions)).toEqual([
    '2026.2.1',
    '2026.12.9',
    '2026.12.10',
  ]);
});

it('trusts only keys that are what they say', () => {
  for (const { keyId, publicKeyPem } of CATALOG_KEYS) {
    expect(publicKeyPem).toContain('BEGIN PUBLIC KEY');
    expect(keyId).toMatch(/^[0-9a-f]{16}$/);
  }
});
