import { LinieError } from '@bendyline/linie';

/** A file in git's index: what the next commit would hold, and how it looked on disk. */
export interface IndexEntry {
  path: string;
  id: string;
  /** As git writes it, such as 0o100644. */
  mode: number;
  /** 0, or 1 to 3 while a merge has a conflict there. */
  stage: number;
  size: number;
  mtimeSeconds: number;
  mtimeNanoseconds: number;
  /** Not on disk, in a sparse checkout. */
  skipWorktree: boolean;
  /** Named with `git add -N`, so known but not staged. */
  intentToAdd: boolean;
}

export const MODE = { file: 0o100644, executable: 0o100755, link: 0o120000, submodule: 0o160000 };

const MAX_ENTRIES = 1_000_000;

/**
 * Read git's index, versions 2 to 4. A split or sparse index is refused by name: what it leaves
 * out would look like files that were removed.
 */
export function readIndex(data: Buffer, hashBytes: 20 | 32): IndexEntry[] {
  if (data.length < 12 || data.toString('latin1', 0, 4) !== 'DIRC') {
    throw new LinieError('The git index is damaged');
  }
  const version = data.readUInt32BE(4);
  const count = data.readUInt32BE(8);
  if (version < 2 || version > 4)
    throw new LinieError(`Linie cannot read git index version ${version}`);
  if (count > MAX_ENTRIES) throw new LinieError('The git index has too many files');

  const entries: IndexEntry[] = [];
  const fixed = 40 + hashBytes + 2;
  let at = 12;
  let previous = '';
  const need = (bytes: number) => {
    if (at + bytes > data.length) throw new LinieError('The git index is damaged');
  };
  for (let index = 0; index < count; index++) {
    const start = at;
    need(fixed);
    const mode = data.readUInt32BE(at + 24);
    const flags = data.readUInt16BE(at + 40 + hashBytes);
    const extended = version >= 3 && (flags & 0x4000) !== 0;
    let more = 0;
    at += fixed;
    if (extended) {
      need(2);
      more = data.readUInt16BE(at);
      at += 2;
    }
    let path: string;
    if (version === 4) {
      let strip = 0;
      for (let byte = 0x80, first = true; byte & 0x80; first = false) {
        need(1);
        byte = data[at++] as number;
        strip = first ? byte & 0x7f : (strip + 1) * 128 + (byte & 0x7f);
        if (strip > previous.length) throw new LinieError('The git index is damaged');
      }
      const end = data.indexOf(0, at);
      if (end === -1) throw new LinieError('The git index is damaged');
      path = previous.slice(0, previous.length - strip) + data.toString('utf8', at, end);
      at = end + 1;
    } else {
      const end = data.indexOf(0, at);
      if (end === -1) throw new LinieError('The git index is damaged');
      path = data.toString('utf8', at, end);
      // Each entry is padded with 1 to 8 zero bytes to a multiple of eight.
      at = start + ((end - start + 8) & ~7);
    }
    previous = path;
    if ((mode & 0o170000) === 0o040000) {
      throw new LinieError(
        'Linie cannot read a sparse git index. Run: git sparse-checkout disable',
      );
    }
    if (
      !path ||
      path.startsWith('/') ||
      path.split('/').some((name) => name === '..' || name === '.' || name === '')
    ) {
      throw new LinieError('The git index is damaged');
    }
    entries.push({
      path,
      id: data.toString('hex', start + 40, start + 40 + hashBytes),
      mode,
      stage: (flags >> 12) & 3,
      size: data.readUInt32BE(start + 36),
      mtimeSeconds: data.readUInt32BE(start + 8),
      mtimeNanoseconds: data.readUInt32BE(start + 12),
      skipWorktree: (more & 0x4000) !== 0,
      intentToAdd: (more & 0x2000) !== 0,
    });
  }
  for (let next = at; next + 8 <= data.length - hashBytes; ) {
    const signature = data.toString('latin1', next, next + 4);
    if (signature === 'link') {
      throw new LinieError(
        'Linie cannot read a split git index. Run: git update-index --no-split-index',
      );
    }
    if (signature === 'sdir') {
      throw new LinieError(
        'Linie cannot read a sparse git index. Run: git sparse-checkout disable',
      );
    }
    next += 8 + data.readUInt32BE(next + 4);
  }
  return entries;
}
