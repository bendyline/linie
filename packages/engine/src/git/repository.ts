import {
  closeSync,
  existsSync,
  fstatSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { LinieError } from '@bendyline/linie';

/**
 * Reads git's own files. Linie never runs `git`: the settings of a repository
 * can make it start programs, and the repository may be hostile. For the same
 * reason everything here has a limit.
 */

const MAX_OBJECT_BYTES = 100_000_000;
const MAX_DELTA_DEPTH = 200;
const MAX_COMMITS = 200_000;
const ID = /^[0-9a-f]{40}$/;

type ObjectType = 'commit' | 'tree' | 'blob' | 'tag';
interface GitObject {
  type: ObjectType;
  data: Buffer;
}
export interface GitFile {
  path: string;
  id: string;
  kind: 'file' | 'link' | 'submodule';
}

const PACK_TYPES: Record<number, ObjectType> = { 1: 'commit', 2: 'tree', 3: 'blob', 4: 'tag' };
const OFFSET_DELTA = 6;
const REFERENCE_DELTA = 7;

export class GitRepository {
  /** The folder with HEAD. */
  readonly #folder: string;
  /** The folder with objects and shared refs. Another one in a linked worktree. */
  readonly #common: string;
  #packs: Pack[] | null = null;

  constructor(project: string) {
    this.#folder = findGitFolder(project);
    const common = readText(join(this.#folder, 'commondir'))?.trim();
    this.#common = common ? resolve(this.#folder, common) : this.#folder;
    const config = readText(join(this.#common, 'config')) ?? '';
    if (/^\s*objectformat\s*=\s*sha256/im.test(config)) {
      throw new LinieError('Linie cannot read git repositories that use SHA-256 yet');
    }
  }

  close(): void {
    for (const pack of this.#packs ?? []) pack.close();
    this.#packs = null;
  }

  /** The commit a branch, tag or full commit id stands for. */
  resolve(name: string): string {
    const id = ID.test(name) ? name : this.#readRef(name);
    if (!id) throw new LinieError(`There is no branch, tag or commit named "${name}"`);
    let object = this.#read(id);
    let commit = id;
    for (let depth = 0; object.type === 'tag' && depth < 10; depth++) {
      commit = /^object ([0-9a-f]{40})$/m.exec(object.data.toString('latin1'))?.[1] ?? '';
      object = this.#read(commit);
    }
    if (object.type !== 'commit') throw new LinieError(`"${name}" is not a commit`);
    return commit;
  }

  /** The newest commit that two branches share, where their work parted. */
  mergeBase(a: string, b: string): string | null {
    const seen = new Set<string>();
    for (const id of this.#ancestors(a)) seen.add(id);
    for (const id of this.#ancestors(b)) if (seen.has(id)) return id;
    return null;
  }

  /** Files that differ between two commits. Folders with the same id are not opened. */
  *changes(from: string, to: string): Generator<{ path: string; from?: GitFile; to?: GitFile }> {
    yield* this.#compare(this.#treeOf(from), this.#treeOf(to), '');
  }

  readFile(id: string): Buffer {
    const object = this.#read(id);
    if (object.type !== 'blob') throw new LinieError(`Object ${id} is not a file`);
    return object.data;
  }

  *#compare(
    from: string | null,
    to: string | null,
    parent: string,
  ): Generator<{ path: string; from?: GitFile; to?: GitFile }> {
    if (from === to) return;
    const before = new Map(from ? this.#readTree(from).map((item) => [item.name, item]) : []);
    const after = to ? this.#readTree(to) : [];
    const pairs = after.map((item) => {
      const old = before.get(item.name);
      before.delete(item.name);
      return { name: item.name, old, item };
    });
    for (const { name, old, item } of [
      ...pairs,
      ...[...before.values()].map((gone) => ({ name: gone.name, old: gone, item: undefined })),
    ]) {
      if (old?.id === item?.id && old?.kind === item?.kind) continue;
      const path = parent + name;
      const folders = [old, item].map((side) => (side?.kind === 'folder' ? side.id : null));
      if (folders[0] || folders[1]) {
        yield* this.#compare(folders[0] ?? null, folders[1] ?? null, `${path}/`);
      }
      const file = (side: typeof old): GitFile | undefined =>
        side && side.kind !== 'folder' ? { path, id: side.id, kind: side.kind } : undefined;
      const [was, is] = [file(old), file(item)];
      if (was || is) yield { path, ...(was && { from: was }), ...(is && { to: is }) };
    }
  }

  #treeOf(commit: string): string {
    const tree = /^tree ([0-9a-f]{40})$/m.exec(this.#read(commit).data.toString('latin1'))?.[1];
    if (!tree) throw new LinieError(`Commit ${commit} is damaged`);
    return tree;
  }

  #readTree(id: string): { name: string; id: string; kind: GitFile['kind'] | 'folder' }[] {
    const { type, data } = this.#read(id);
    if (type !== 'tree') throw new LinieError(`Object ${id} is not a folder`);
    const entries = [];
    for (let at = 0; at < data.length; ) {
      const space = data.indexOf(0x20, at);
      const end = data.indexOf(0, space);
      if (space === -1 || end === -1 || end + 21 > data.length) {
        throw new LinieError(`Folder ${id} is damaged`);
      }
      const mode = data.toString('latin1', at, space);
      entries.push({
        name: data.toString('utf8', space + 1, end),
        id: data.toString('hex', end + 1, end + 21),
        kind:
          mode === '40000'
            ? ('folder' as const)
            : mode === '120000'
              ? ('link' as const)
              : mode === '160000'
                ? ('submodule' as const)
                : ('file' as const),
      });
      at = end + 21;
    }
    return entries;
  }

  /** A commit and everything before it, newest first. */
  *#ancestors(start: string): Generator<string> {
    const read = (id: string) => {
      const text = this.#read(id).data.toString('latin1');
      const header = text.slice(0, text.indexOf('\n\n'));
      return {
        id,
        time: Number(/^committer .* (\d+) [+-]\d{4}$/m.exec(header)?.[1] ?? 0),
        parents: [...header.matchAll(/^parent ([0-9a-f]{40})$/gm)].map(
          (match) => match[1] as string,
        ),
      };
    };
    const seen = new Set([start]);
    const queue = [read(start)];
    while (queue.length > 0 && seen.size < MAX_COMMITS) {
      const next = queue.reduce((best, item) => (item.time > best.time ? item : best));
      queue.splice(queue.indexOf(next), 1);
      yield next.id;
      for (const parent of next.parents) {
        // A shallow clone ends somewhere.
        if (seen.has(parent) || !this.#has(parent)) continue;
        seen.add(parent);
        queue.push(read(parent));
      }
    }
  }

  #readRef(name: string, depth = 0): string | null {
    if (depth > 5 || !/^[\w./@+-]{1,250}$/.test(name) || name.includes('..')) return null;
    const packed = readText(join(this.#common, 'packed-refs')) ?? '';
    for (const prefix of ['', 'refs/', 'refs/heads/', 'refs/tags/', 'refs/remotes/']) {
      const full = prefix + name;
      const text =
        readText(join(this.#folder, full))?.trim() ?? readText(join(this.#common, full))?.trim();
      if (text && ID.test(text)) return text;
      const target = text && /^ref: (\S+)$/.exec(text)?.[1];
      if (target) return this.#readRef(target, depth + 1);
      const line = packed.split('\n').find((item) => item.slice(41) === full);
      if (line && ID.test(line.slice(0, 40))) return line.slice(0, 40);
    }
    return null;
  }

  #has(id: string): boolean {
    return existsSync(this.#loosePath(id)) || this.#openPacks().some((pack) => pack.find(id) >= 0);
  }

  #loosePath(id: string): string {
    return join(this.#common, 'objects', id.slice(0, 2), id.slice(2));
  }

  #read(id: string, depth = 0): GitObject {
    if (!ID.test(id)) throw new LinieError('The git repository is damaged');
    const loose = readBytes(this.#loosePath(id));
    if (loose) {
      const data = inflate(loose, MAX_OBJECT_BYTES);
      const end = data.indexOf(0);
      const type = data.toString('latin1', 0, end).split(' ')[0] as ObjectType;
      return { type, data: data.subarray(end + 1) };
    }
    for (const pack of this.#openPacks()) {
      const offset = pack.find(id);
      if (offset >= 0) return this.#readPacked(pack, offset, depth);
    }
    throw new LinieError(`The git repository has no object ${id}. It may be a shallow clone.`);
  }

  #readPacked(pack: Pack, offset: number, depth: number): GitObject {
    if (depth > MAX_DELTA_DEPTH) throw new LinieError('The git repository is damaged');
    const entry = pack.entry(offset);
    if (entry.base === null) {
      const type = PACK_TYPES[entry.type];
      if (!type) throw new LinieError('The git repository is damaged');
      return { type, data: entry.data };
    }
    const base =
      typeof entry.base === 'number'
        ? this.#readPacked(pack, entry.base, depth + 1)
        : this.#read(entry.base, depth + 1);
    return { type: base.type, data: applyDelta(base.data, entry.data) };
  }

  #openPacks(): Pack[] {
    if (this.#packs) return this.#packs;
    const folder = join(this.#common, 'objects', 'pack');
    let names: string[] = [];
    try {
      names = readdirSync(folder).filter((name) => /^pack-[0-9a-f]+\.idx$/.test(name));
    } catch {
      // A new repository has no packs.
    }
    this.#packs = names.map((name) => new Pack(join(folder, name.slice(0, -4))));
    return this.#packs;
  }
}

/** One pack file with its index (version 2, which git has written since 2008). */
class Pack {
  readonly #index: Buffer;
  readonly #count: number;
  readonly #file: number;
  readonly #size: number;

  constructor(path: string) {
    this.#index = readFileSync(`${path}.idx`);
    if (this.#index.readUInt32BE(0) !== 0xff744f63 || this.#index.readUInt32BE(4) !== 2) {
      throw new LinieError('The git repository has a pack that Linie cannot read');
    }
    this.#count = this.#index.readUInt32BE(8 + 255 * 4);
    this.#file = openSync(`${path}.pack`, 'r');
    this.#size = fstatSync(this.#file).size;
  }

  close(): void {
    closeSync(this.#file);
  }

  /** Where an object starts in the pack, or -1. */
  find(id: string): number {
    const wanted = Buffer.from(id, 'hex');
    const first = wanted[0] as number;
    let low = first === 0 ? 0 : this.#index.readUInt32BE(8 + (first - 1) * 4);
    let high = this.#index.readUInt32BE(8 + first * 4) - 1;
    const names = 8 + 256 * 4;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const at = names + middle * 20;
      const order = wanted.compare(this.#index, at, at + 20);
      if (order === 0) return this.#offset(middle);
      if (order < 0) high = middle - 1;
      else low = middle + 1;
    }
    return -1;
  }

  #offset(position: number): number {
    const offsets = 8 + 256 * 4 + this.#count * 24;
    const value = this.#index.readUInt32BE(offsets + position * 4);
    if (value < 0x80000000) return value;
    // Offsets above 2 GB are in a table of their own.
    const large = offsets + this.#count * 4 + (value - 0x80000000) * 8;
    return Number(this.#index.readBigUInt64BE(large));
  }

  entry(offset: number): { type: number; data: Buffer; base: number | string | null } {
    const head = this.#bytes(offset, 64);
    let at = 0;
    const next = () => head[at++] ?? 0;
    let byte = next();
    const type = (byte >> 4) & 7;
    let size = byte & 15;
    for (let shift = 4; byte & 0x80; shift += 7) {
      byte = next();
      size += (byte & 0x7f) * 2 ** shift;
    }
    if (size > MAX_OBJECT_BYTES)
      throw new LinieError('The git repository has a file that is too large');

    let base: number | string | null = null;
    if (type === OFFSET_DELTA) {
      byte = next();
      let distance = byte & 0x7f;
      while (byte & 0x80) {
        byte = next();
        distance = (distance + 1) * 128 + (byte & 0x7f);
      }
      if (distance <= 0 || distance > offset) throw new LinieError('The git repository is damaged');
      base = offset - distance;
    } else if (type === REFERENCE_DELTA) {
      base = head.toString('hex', at, at + 20);
      at += 20;
    }
    // Compression makes nothing much longer than it was.
    const packed = this.#bytes(offset + at, size + Math.ceil(size / 1000) + 128);
    return { type, base, data: inflate(packed, size) };
  }

  #bytes(offset: number, length: number): Buffer {
    const buffer = Buffer.alloc(Math.max(0, Math.min(length, this.#size - offset)));
    const read = readSync(this.#file, buffer, 0, buffer.length, offset);
    return buffer.subarray(0, read);
  }
}

/** Build a file from an older one and a list of copies and additions. */
export function applyDelta(base: Buffer, delta: Buffer): Buffer {
  let at = 0;
  const byte = () => {
    const value = delta[at++];
    if (value === undefined) throw new LinieError('The git repository is damaged');
    return value;
  };
  const size = () => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const part = byte();
      value += (part & 0x7f) * 2 ** shift;
      if (!(part & 0x80)) return value;
    }
  };
  const baseSize = size();
  const resultSize = size();
  if (baseSize !== base.length || resultSize > MAX_OBJECT_BYTES) {
    throw new LinieError('The git repository is damaged');
  }
  const parts: Buffer[] = [];
  let total = 0;
  while (at < delta.length) {
    const command = byte();
    let part: Buffer;
    if (command & 0x80) {
      let offset = 0;
      let length = 0;
      for (let bit = 0; bit < 4; bit++) if (command & (1 << bit)) offset += byte() * 2 ** (bit * 8);
      for (let bit = 0; bit < 3; bit++) {
        if (command & (16 << bit)) length += byte() * 2 ** (bit * 8);
      }
      part = base.subarray(offset, offset + (length || 0x10000));
    } else {
      part = delta.subarray(at, at + command);
      at += command;
    }
    total += part.length;
    if (part.length === 0 || total > resultSize)
      throw new LinieError('The git repository is damaged');
    parts.push(part);
  }
  if (total !== resultSize) throw new LinieError('The git repository is damaged');
  return Buffer.concat(parts);
}

function inflate(data: Buffer, maxOutputLength: number): Buffer {
  try {
    return maxOutputLength === 0 ? Buffer.alloc(0) : inflateSync(data, { maxOutputLength });
  } catch {
    throw new LinieError('The git repository is damaged, or has a file that is too large');
  }
}

function findGitFolder(project: string): string {
  for (let folder = resolve(project); ; folder = dirname(folder)) {
    const path = join(folder, '.git');
    if (existsSync(path)) {
      if (statSync(path).isDirectory()) return path;
      // Linked worktrees and submodules have a file that points to the real folder.
      const target = /^gitdir: (.+)$/m.exec(readText(path) ?? '')?.[1]?.trim();
      if (target) return isAbsolute(target) ? target : resolve(folder, target);
    }
    if (dirname(folder) === folder) throw new LinieError(`${project} is not in a git repository`);
  }
}

function readBytes(path: string): Buffer | null {
  try {
    return readFileSync(path);
  } catch {
    return null;
  }
}

function readText(path: string): string | null {
  return readBytes(path)?.toString('utf8') ?? null;
}
