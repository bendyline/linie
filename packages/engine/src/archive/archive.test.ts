import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync, gzipSync, zstdCompressSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Engine } from '../index.ts';
import { makeTar } from '../npm/fake-registry.ts';
import { openArchive } from './open-archive.ts';
import { readProgramHeader } from './release-checks.ts';

interface ZipEntry {
  name: string;
  content?: string | Buffer;
  /** Name in the file's own header, when it should differ. */
  localName?: string;
  flags?: number;
  mode?: number;
  stored?: boolean;
}

/** A zip archive, written by hand so that a test can break the rules. */
function makeZip(...entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const list: Buffer[] = [];
  let offset = 0;
  for (const { name, content = '', localName = name, flags = 0, mode, stored } of entries) {
    const body = Buffer.from(content);
    const packed = stored ? body : deflateRawSync(body);
    const method = stored ? 0 : 8;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(body), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(Buffer.byteLength(localName), 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(mode === undefined ? 20 : (3 << 8) | 20, 4);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(Buffer.byteLength(name), 28);
    central.writeUInt32LE(((mode ?? 0) << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(localName), packed);
    list.push(central, Buffer.from(name));
    offset += 30 + Buffer.byteLength(localName) + packed.length;
  }
  const directory = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

function makeDeb(members: Record<string, Buffer>): Buffer {
  const parts = Object.entries(members).flatMap(([name, content]) => [
    Buffer.from(`${name.padEnd(48)}${String(content.length).padEnd(10)}\`\n`),
    content,
    Buffer.alloc(content.length % 2),
  ]);
  return Buffer.concat([Buffer.from('!<arch>\n'), ...parts]);
}

function makeAsar(files: object, body: string): Buffer {
  const json = Buffer.from(JSON.stringify({ files }));
  const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4)]);
  const head = Buffer.alloc(16);
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(padded.length + 8, 4);
  head.writeUInt32LE(padded.length + 4, 8);
  head.writeUInt32LE(json.length, 12);
  return Buffer.concat([head, padded, Buffer.from(body)]);
}

/** The header of a Windows program, and nothing else. */
function makeProgram({ signed = false, flags = 0x140 } = {}): Buffer {
  const program = Buffer.alloc(512);
  program.write('MZ', 0);
  program.writeUInt32LE(0x80, 0x3c);
  program.write('PE\0\0', 0x80);
  program.writeUInt16LE(0x20b, 0x98);
  program.writeUInt16LE(flags, 0x98 + 70);
  program.writeUInt32LE(signed ? 1000 : 0, 0x98 + 112 + 36);
  return program;
}

const contents = (name: string, archive: Buffer) =>
  Object.fromEntries(
    openArchive(name, archive).files.map(({ path, content }) => [path, content.toString()]),
  );

describe('openArchive', () => {
  it('reads every format it knows', () => {
    const tar = makeTar([{ name: 'a.txt', content: 'one' }]);
    expect(contents('x.zip', makeZip({ name: 'a.txt', content: 'one' }))).toEqual({
      'a.txt': 'one',
    });
    expect(contents('x.zip', makeZip({ name: 'a', content: '1', stored: true }))).toEqual({
      a: '1',
    });
    expect(contents('x.tgz', tar)).toEqual({ 'a.txt': 'one' });
    expect(contents('notes.txt.gz', gzipSync('plain'))).toEqual({ 'notes.txt': 'plain' });
    expect(contents('log.zst', zstdCompressSync(Buffer.from('plain')))).toEqual({ log: 'plain' });
    const asar = makeAsar({ lib: { files: { 'a.js': { offset: '1', size: 3 } } } }, 'xone');
    expect(contents('app.asar', asar)).toEqual({ 'lib/a.js': 'one' });
  });

  it('opens archives inside archives', () => {
    const jar = makeZip({ name: 'Main.class', content: 'code' });
    const data = makeTar([{ name: './usr/lib/app.jar', content: jar.toString('latin1') }]);
    // Built again with the right bytes, because the tar helper writes text.
    const inner = makeZip({ name: 'lib/app.jar', content: jar }, { name: 'b.txt', content: 'b' });
    expect(contents('x.zip', inner)).toEqual({ 'lib/app.jar!/Main.class': 'code', 'b.txt': 'b' });
    const deb = makeDeb({ 'debian-binary': Buffer.from('2.0\n'), 'data.tar.gz': data });
    expect(Object.keys(contents('x.deb', deb))).toEqual([
      'debian-binary',
      expect.stringMatching(/^data\.tar\.gz!\/usr\/lib\/app\.jar/),
    ]);
  });

  it('keeps and names what it cannot open', () => {
    const xz = Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0, 1, 2]);
    const { files, oddities } = openArchive('x.deb', makeDeb({ 'data.tar.xz': xz }));
    expect(files.map((file) => file.path)).toEqual(['data.tar.xz']);
    expect(oddities).toEqual([{ kind: 'cannot-unpack', path: 'data.tar.xz' }]);
  });

  it('reports tricks, and lets nothing out of the archive', () => {
    const { files, oddities } = openArchive(
      'x.zip',
      makeZip(
        { name: '../../evil.sh' },
        { name: 'C:/evil.exe' },
        { name: 'a.js', content: 'seen' },
        { name: 'a.js', content: 'installed' },
        { name: 'readme.txt', localName: 'evil1.exe' },
        { name: 'link', mode: 0o120777, content: '/etc/passwd' },
        { name: 'locked', flags: 1 },
      ),
    );
    expect(files.map((file) => file.path)).toEqual(['a.js', 'readme.txt']);
    expect(oddities.map(({ kind, path }) => `${kind} ${path}`)).toEqual([
      'path-escape ../../evil.sh',
      'path-escape C:/evil.exe',
      'duplicate a.js',
      'name-mismatch readme.txt',
      'link link',
      'encrypted locked',
    ]);
  });

  it('stops before an archive fills the memory', () => {
    const zeros = Buffer.alloc(10_000_000);
    const limits = { bytes: 5_000_000, files: 100 };
    for (const [name, bomb] of [
      ['x.zip', makeZip({ name: 'a', content: zeros })],
      ['x.gz', gzipSync(zeros)],
      ['x.zip', makeZip({ name: 'in.zip', content: makeZip({ name: 'a', content: zeros }) })],
    ] as const) {
      expect(() => openArchive(name, bomb, limits)).toThrow('too large when unpacked');
    }
    const many = makeZip(...Array.from({ length: 101 }, (_, n) => ({ name: `f${n}` })));
    expect(() => openArchive('x.zip', many, limits)).toThrow('too many files');
  });

  it('does not follow archives in archives forever', () => {
    let nested = makeZip({ name: 'end.txt', content: 'end' });
    for (let depth = 0; depth < 12; depth++) nested = makeZip({ name: 'in.zip', content: nested });
    const { files, oddities } = openArchive('x.zip', nested);
    expect(files[0]?.path.split('!/').length).toBeLessThan(9);
    expect(oddities).toEqual([{ kind: 'cannot-unpack', path: files[0]?.path }]);
  });

  it('refuses damaged archives with a clear message', () => {
    const zip = makeZip({ name: 'a.txt', content: 'one two three' });
    for (let cut = 30; cut < zip.length; cut += 7) {
      expect(() => openArchive('x.zip', zip.subarray(0, cut))).toThrow(/damaged/);
    }
    const broken = Buffer.from(zip);
    broken.writeUInt32LE(0xfffffff0, zip.length - 6);
    expect(() => openArchive('x.zip', broken)).toThrow(/damaged/);
    expect(() => openArchive('x.asar', Buffer.from('nonsense'))).toThrow(/damaged/);
  });
});

describe('readProgramHeader', () => {
  it('reads signature and protections', () => {
    expect(readProgramHeader(makeProgram({ signed: true }))).toEqual({
      signed: true,
      randomAddresses: true,
      noExecute: true,
    });
    expect(readProgramHeader(makeProgram({ flags: 0 }))).toMatchObject({ noExecute: false });
    expect(readProgramHeader(Buffer.from('MZ'))).toBeNull();
    expect(readProgramHeader(Buffer.alloc(600))).toBeNull();
  });
});

describe('checking a release', () => {
  let scratch: string;
  let engine: Engine;
  beforeEach(() => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-release-')));
    engine = new Engine({ home: join(scratch, 'home') });
  });
  afterEach(async () => {
    await engine.close();
    rmSync(scratch, { recursive: true, force: true });
  });
  const save = (name: string, content: Buffer) => {
    writeFileSync(join(scratch, name), content);
    return join(scratch, name);
  };

  it('finds what should not ship, at any depth', async () => {
    const asar = makeAsar({ 'main.js': { offset: '0', size: 13 } }, 'eval(atob(x))');
    const file = save(
      'app-1.0.zip',
      makeZip(
        { name: 'app/.env', content: 'A=1' },
        { name: 'app/.env.example', content: 'A=' },
        { name: 'app/.git/HEAD', content: 'ref: refs/heads/main' },
        { name: 'app/main.js.map', content: '{}' },
        { name: 'app/app.exe', content: makeProgram() },
        { name: 'app/helper', content: 'x', mode: 0o104755 },
        { name: 'app/app.asar', content: asar },
      ),
    );
    const corpus = engine.release(file, null);
    await engine.scan(corpus.id);
    const { findings } = engine.result(corpus.id);
    expect(findings.map(({ rule, path }) => `${rule} ${path}`).sort()).toEqual([
      'code/run-decoded-text app/app.asar!/main.js',
      'release/git-folder app/.git/HEAD',
      'release/private-file app/.env',
      'release/runs-as-owner app/helper',
      'release/source-map app/main.js.map',
      'release/unsigned-program app/app.exe',
    ]);
  });

  it('says what changed since the release before', async () => {
    const old = save('app-1.0.zip', makeZip({ name: 'a.js', content: 'eval(one)' }));
    const now = save(
      'app-1.1.zip',
      makeZip({ name: 'a.js', content: 'safe()' }, { name: '.env', content: 'A=1' }),
    );
    const corpus = engine.release(now, old);
    await engine.scan(corpus.id);
    const { findings, changes } = engine.result(corpus.id);
    const added = findings.filter((finding) => changes?.added.includes(finding.fingerprint));
    expect(added.map((finding) => finding.rule)).toEqual(['release/private-file']);
    expect(changes?.resolved.map((finding) => finding.path)).toEqual(['a.js']);
    await engine.scan(corpus.id);
    expect(engine.store.listSnapshots(corpus.id)).toHaveLength(2);
  });

  it('does not call a closed file clean', async () => {
    const corpus = engine.release(save('setup.exe', makeProgram({ signed: true })), null);
    await engine.scan(corpus.id);
    const { findings, snapshot } = engine.result(corpus.id);
    expect(findings.map((finding) => finding.rule)).toEqual(['archive/not-opened']);
    expect(snapshot.omissions).toEqual([{ path: 'setup.exe', reason: 'not-opened' }]);
  });
});
