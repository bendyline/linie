import { inflateRawSync, zstdDecompressSync } from 'node:zlib';
import { LinieError } from '@bendyline/linie';
import { type Budget, OverBudgetError } from './budget.ts';
import { type ArchiveContent, FileCollector, insidePath } from './entry.ts';

const END = 0x06054b50;
const END_64 = 0x06064b50;
const LOCATOR_64 = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const ENCRYPTED = 1;
const UTF8_NAME = 1 << 11;
const UNIX = 3;
const LINK_MODE = 0o120000;

/**
 * Read a zip archive. It trusts the list at the end, as most tools do, and
 * reports files whose own header gives another name, because tools that read
 * from the start would see something else.
 */
export function readZip(zip: Buffer, budget: Budget): ArchiveContent {
  const collector = new FileCollector();
  try {
    const { count, offset } = findList(zip);
    let at = offset;
    for (let index = 0; index < count; index++) {
      if (zip.readUInt32LE(at) !== CENTRAL) throw damaged();
      const flags = zip.readUInt16LE(at + 8);
      const method = zip.readUInt16LE(at + 10);
      const nameLength = zip.readUInt16LE(at + 28);
      const extraLength = zip.readUInt16LE(at + 30);
      const commentLength = zip.readUInt16LE(at + 32);
      const rawName = zip.subarray(at + 46, at + 46 + nameLength);
      const name = rawName.toString(flags & UTF8_NAME ? 'utf8' : 'latin1');
      const extra = zip.subarray(at + 46 + nameLength, at + 46 + nameLength + extraLength);
      const sizes = readSizes(zip, at, extra);
      const isUnix = zip.readUInt8(at + 5) === UNIX;
      const mode = isUnix ? zip.readUInt32LE(at + 38) >>> 16 : null;
      at += 46 + nameLength + extraLength + commentLength;

      if (name.endsWith('/')) continue;
      budget.spendFile();
      const path = insidePath(name);
      if (path === null || path === '') {
        collector.oddities.push({ kind: 'path-escape', path: name });
        continue;
      }
      if (mode !== null && (mode & 0o170000) === LINK_MODE) {
        collector.oddities.push({ kind: 'link', path });
        continue;
      }
      if (flags & ENCRYPTED) {
        collector.oddities.push({ kind: 'encrypted', path });
        continue;
      }

      if (zip.readUInt32LE(sizes.offset) !== LOCAL) throw damaged();
      const localName = zip.readUInt16LE(sizes.offset + 26);
      const start = sizes.offset + 30 + localName + zip.readUInt16LE(sizes.offset + 28);
      const ownName = zip.subarray(sizes.offset + 30, sizes.offset + 30 + localName);
      if (!ownName.equals(rawName)) collector.oddities.push({ kind: 'name-mismatch', path });

      const packed = zip.subarray(start, start + sizes.packed);
      if (packed.length !== sizes.packed) throw damaged();
      const content = unpack(packed, method, budget);
      if (content === null) {
        collector.oddities.push({ kind: 'cannot-unpack', path });
        continue;
      }
      budget.spendBytes(content.length);
      collector.add(path, content, mode === null ? null : mode & 0o7777);
    }
  } catch (error) {
    // Reading past the end means that a length in the file was wrong.
    if (error instanceof RangeError) throw damaged();
    throw error;
  }
  return collector.finish();
}

function unpack(packed: Buffer, method: number, budget: Budget): Buffer | null {
  // Whatever size the archive claims, stop at what the budget allows.
  const maxOutputLength = Math.max(1, budget.bytes);
  try {
    if (method === 0) return Buffer.from(packed);
    if (method === 8) return inflateRawSync(packed, { maxOutputLength });
    if (method === 93) return zstdDecompressSync(packed, { maxOutputLength });
    return null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') {
      throw new OverBudgetError('It is too large when unpacked');
    }
    throw damaged();
  }
}

/** Where the list of files starts, and how many it has. */
function findList(zip: Buffer): { count: number; offset: number } {
  // A comment of up to 64 KB may follow the end record.
  const earliest = Math.max(0, zip.length - 22 - 0xffff);
  for (let at = zip.length - 22; at >= earliest; at--) {
    if (zip.readUInt32LE(at) !== END) continue;
    const count = zip.readUInt16LE(at + 10);
    const offset = zip.readUInt32LE(at + 16);
    if (count !== 0xffff && offset !== 0xffffffff) return { count, offset };
    if (at < 20 || zip.readUInt32LE(at - 20) !== LOCATOR_64) return { count, offset };
    const end = Number(zip.readBigUInt64LE(at - 20 + 8));
    if (zip.readUInt32LE(end) !== END_64) throw damaged();
    return {
      count: Number(zip.readBigUInt64LE(end + 32)),
      offset: Number(zip.readBigUInt64LE(end + 48)),
    };
  }
  throw damaged();
}

/** Sizes and position of a file. Large ones are in an extra field. */
function readSizes(zip: Buffer, at: number, extra: Buffer): { packed: number; offset: number } {
  let packed = zip.readUInt32LE(at + 20);
  const full = zip.readUInt32LE(at + 24);
  let offset = zip.readUInt32LE(at + 42);
  for (let field = 0; field + 4 <= extra.length; ) {
    const length = extra.readUInt16LE(field + 2);
    if (extra.readUInt16LE(field) === 1) {
      let value = field + 4;
      const next = () => {
        const result = Number(extra.readBigUInt64LE(value));
        value += 8;
        return result;
      };
      if (full === 0xffffffff) next();
      if (packed === 0xffffffff) packed = next();
      if (offset === 0xffffffff) offset = next();
    }
    field += 4 + length;
  }
  return { packed, offset };
}

function damaged(): LinieError {
  return new LinieError('The zip archive is damaged');
}
