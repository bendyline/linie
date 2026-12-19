import { gunzipSync, zstdDecompressSync } from 'node:zlib';
import { LinieError } from '@bendyline/linie';
import { Budget, OverBudgetError } from './budget.ts';
import { type ArchiveContent, type ArchiveFile, FileCollector, insidePath } from './entry.ts';
import { readTar } from './read-tar.ts';
import { readZip } from './read-zip.ts';

const LIMITS = { bytes: 1_500_000_000, files: 200_000 };
/** An installer in a package in a zip is three. More is a trick or a mistake. */
const MAX_DEPTH = 6;
/** Looking like a zip is common for data files, so nested ones also need a telling name. */
const NESTED_ZIP = /\.(?:zip|jar|war|ear|aar|apk|vsix|nupkg|whl|egg|xpi|crx|ipa|appx|msix|asar)$/i;

type Format =
  | 'zip'
  | 'tar'
  | 'gzip'
  | 'zstd'
  | 'deb'
  | 'asar'
  | 'xz'
  | 'msi'
  | '7z'
  | 'rar'
  | 'cab';

/** Open an archive and everything inside it. Nothing is written to disk or run. */
export function openArchive(name: string, content: Buffer, limits = LIMITS): ArchiveContent {
  const format = detect(name, content);
  if (!format) throw new LinieError('Linie does not know this kind of file');
  return open(name, content, format, new Budget(limits), 0);
}

function open(
  name: string,
  content: Buffer,
  format: Format,
  budget: Budget,
  depth: number,
): ArchiveContent {
  const { files, oddities } = readOne(name, content, format, budget);
  const result: ArchiveContent = { files: [], oddities };
  for (const file of files) {
    const inner = nestedFormat(file);
    if (!inner || depth === MAX_DEPTH) {
      result.files.push(file);
      if (inner) result.oddities.push({ kind: 'cannot-unpack', path: file.path });
      continue;
    }
    try {
      const nested = open(file.path, file.content, inner, budget, depth + 1);
      // `!` marks where one archive ends and the next begins, as Java does.
      const within = (path: string) => `${file.path}!/${path}`;
      for (const item of nested.files) result.files.push({ ...item, path: within(item.path) });
      for (const item of nested.oddities)
        result.oddities.push({ ...item, path: within(item.path) });
    } catch (error) {
      if (!(error instanceof LinieError) || error instanceof OverBudgetError) throw error;
      result.files.push(file);
      result.oddities.push({ kind: 'cannot-unpack', path: file.path });
    }
  }
  return result;
}

function nestedFormat(file: ArchiveFile): Format | null {
  const format = detect(file.path, file.content);
  return format === 'zip' && !NESTED_ZIP.test(file.path) ? null : format;
}

function readOne(name: string, content: Buffer, format: Format, budget: Budget): ArchiveContent {
  switch (format) {
    case 'zip':
      return readZip(content, budget);
    case 'tar':
      return readTar(content, budget);
    case 'deb':
      return readDeb(content, budget);
    case 'asar':
      return readAsar(content, budget);
    case 'gzip':
    case 'zstd': {
      const inner = decompress(content, format, budget);
      if (isTar(inner)) return readTar(inner, budget);
      budget.spendFile();
      budget.spendBytes(inner.length);
      const base = name.split('/').at(-1) ?? name;
      const path = base.replace(/\.(?:gz|zst)$/i, '') || 'content';
      return { files: [{ path, content: inner, mode: null }], oddities: [] };
    }
    default:
      throw new LinieError(`Linie cannot look inside ${format} files yet`);
  }
}

function decompress(content: Buffer, format: 'gzip' | 'zstd', budget: Budget): Buffer {
  const maxOutputLength = Math.max(1, budget.bytes);
  try {
    return format === 'gzip'
      ? gunzipSync(content, { maxOutputLength })
      : zstdDecompressSync(content, { maxOutputLength });
  } catch (error) {
    const tooLarge = (error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE';
    if (tooLarge) throw new OverBudgetError('It is too large when unpacked');
    throw new LinieError('The file is damaged');
  }
}

/** Judge a file by its first bytes. Names can lie, and some formats have no clear start. */
function detect(name: string, content: Buffer): Format | null {
  const starts = (...bytes: number[]) => bytes.every((byte, index) => content[index] === byte);
  if (starts(0x50, 0x4b, 0x03, 0x04) || starts(0x50, 0x4b, 0x05, 0x06)) return 'zip';
  if (starts(0x1f, 0x8b)) return 'gzip';
  if (starts(0x28, 0xb5, 0x2f, 0xfd)) return 'zstd';
  if (content.toString('latin1', 0, 8) === '!<arch>\n' && /\.deb$/i.test(name)) return 'deb';
  if (starts(0xfd, 0x37, 0x7a, 0x58, 0x5a)) return 'xz';
  if (starts(0x37, 0x7a, 0xbc, 0xaf)) return '7z';
  if (content.toString('latin1', 0, 4) === 'Rar!') return 'rar';
  if (content.toString('latin1', 0, 4) === 'MSCF') return 'cab';
  if (starts(0xd0, 0xcf, 0x11, 0xe0) && /\.msi$/i.test(name)) return 'msi';
  if (/\.asar$/i.test(name)) return 'asar';
  return isTar(content) ? 'tar' : null;
}

function isTar(content: Buffer): boolean {
  return content.toString('latin1', 257, 262) === 'ustar';
}

/** A Debian package is an `ar` archive with two tar archives in it. */
function readDeb(deb: Buffer, budget: Budget): ArchiveContent {
  const collector = new FileCollector();
  for (let at = 8; at + 60 <= deb.length; ) {
    const name = deb
      .toString('latin1', at, at + 16)
      .trim()
      .replace(/\/$/, '');
    const size = Number(deb.toString('latin1', at + 48, at + 58).trim());
    if (!Number.isInteger(size) || size < 0 || at + 60 + size > deb.length) {
      throw new LinieError('The package is damaged');
    }
    const content = deb.subarray(at + 60, at + 60 + size);
    const path = insidePath(name);
    if (path) {
      budget.spendFile();
      budget.spendBytes(size);
      collector.add(path, Buffer.from(content), null);
    }
    at += 60 + size + (size % 2);
  }
  return collector.finish();
}

/** Electron's archive: a JSON list of files, followed by their content. */
function readAsar(asar: Buffer, budget: Budget): ArchiveContent {
  const collector = new FileCollector();
  let list: unknown;
  let start: number;
  try {
    start = 8 + asar.readUInt32LE(4);
    list = JSON.parse(asar.toString('utf8', 16, 16 + asar.readUInt32LE(12)));
  } catch {
    throw new LinieError('The asar archive is damaged');
  }
  const visit = (folder: unknown, parent: string, depth: number) => {
    const { files } = (folder ?? {}) as { files?: Record<string, Record<string, unknown>> };
    if (!files || depth > 100) return;
    for (const [name, entry] of Object.entries(files)) {
      const path = insidePath(parent + name);
      if (path === null) collector.oddities.push({ kind: 'path-escape', path: parent + name });
      else if (entry.files) visit(entry, `${path}/`, depth + 1);
      else if (entry.link !== undefined) collector.oddities.push({ kind: 'link', path });
      // Unpacked files sit in a folder beside the archive.
      else if (entry.unpacked !== true) {
        const offset = start + Number(entry.offset);
        const size = Number(entry.size);
        if (!(offset >= start && size >= 0 && offset + size <= asar.length)) {
          throw new LinieError('The asar archive is damaged');
        }
        budget.spendFile();
        budget.spendBytes(size);
        collector.add(path, Buffer.from(asar.subarray(offset, offset + size)), null);
      }
    }
  };
  visit(list, '', 0);
  return collector.finish();
}
