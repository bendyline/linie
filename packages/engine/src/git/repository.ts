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
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { type GitBranch, LinieError } from '@bendyline/linie';
import { readGitConfig, settingOf } from '../analyzers/git-config.ts';
import { type GitLocation, locateGit, readText } from './locate.ts';
import {
  type CommitObject,
  type GitChange,
  type GitFile,
  type GitRemote,
  type GitSource,
  UnsupportedRepositoryError,
  isGitName,
  parseCommit,
} from './source.ts';

/**
 * Reads git's own files. Linie does not run `git` for this: the settings of a repository can
 * make it start programs, and the repository may be hostile. For the same reason everything here
 * has a limit.
 */

const MAX_OBJECT_BYTES = 100_000_000;
const MAX_DELTA_DEPTH = 200;
const MAX_COMMITS = 200_000;
const MAX_REFS = 20_000;
const ID = /^[0-9a-f]{40}$/;

type ObjectType = 'commit' | 'tree' | 'blob' | 'tag';
interface GitObject {
  type: ObjectType;
  data: Buffer;
}
export type { GitFile } from './source.ts';

const PACK_TYPES: Record<number, ObjectType> = { 1: 'commit', 2: 'tree', 3: 'blob', 4: 'tag' };
const OFFSET_DELTA = 6;
const REFERENCE_DELTA = 7;

export class GitRepository implements GitSource {
  readonly location: GitLocation;
  readonly hash = 'sha1';
  readonly readBy = 'linie';
  /** The folder with HEAD. */
  readonly #folder: string;
  /** The folder with objects and shared refs. Another one in a linked worktree. */
  readonly #common: string;
  #packs: Pack[] | null = null;
  readonly #commits = new Map<string, CommitObject>();

  constructor(project: string) {
    const location = locateGit(project);
    if (!location) throw new LinieError(`${project} is not in a git repository`);
    this.location = location;
    this.#folder = location.folder;
    this.#common = location.common;
    const config = readGitConfig(readText(join(this.#common, 'config')) ?? '');
    if (settingOf(config, 'extensions', 'objectformat')?.toLowerCase() === 'sha256') {
      throw new UnsupportedRepositoryError(
        'Linie cannot read git repositories that use SHA-256 yet',
      );
    }
    if (settingOf(config, 'extensions', 'refstorage')?.toLowerCase() === 'reftable') {
      throw new UnsupportedRepositoryError(
        'Linie cannot read git repositories that keep their branches in a reftable yet',
      );
    }
  }

  close(): void {
    for (const pack of this.#packs ?? []) pack.close();
    this.#packs = null;
  }

  branch(): string | null {
    const text = readText(join(this.#folder, 'HEAD'))?.trim() ?? '';
    return /^ref: refs\/heads\/(\S+)$/.exec(text)?.[1] ?? null;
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

  tryResolve(name: string): string | null {
    try {
      return this.resolve(name);
    } catch {
      return null;
    }
  }

  branches(limit: number): GitBranch[] {
    const refs = new Map<string, string>();
    for (const line of (readText(join(this.#common, 'packed-refs')) ?? '').split('\n')) {
      const match = /^([0-9a-f]{40}) (refs\/(?:heads|remotes)\/\S+)$/.exec(line);
      if (match) refs.set(match[2] as string, match[1] as string);
      if (refs.size >= MAX_REFS) break;
    }
    for (const kind of ['heads', 'remotes']) {
      for (const [name, text] of looseRefs(join(this.#common, 'refs', kind), `refs/${kind}/`)) {
        if (ID.test(text)) refs.set(name, text);
      }
    }
    const branches = [...refs]
      .map(([ref, commit]) => ({
        name: ref.replace(/^refs\/(?:heads|remotes)\//, ''),
        remote: ref.startsWith('refs/remotes/'),
        commit,
      }))
      .filter((branch) => !(branch.remote && branch.name.endsWith('/HEAD')));
    branches.sort((a, b) => Number(a.remote) - Number(b.remote) || a.name.localeCompare(b.name));
    return branches.slice(0, limit);
  }

  remotes(): GitRemote[] {
    return readRemotes(readText(join(this.#common, 'config')) ?? '');
  }

  remoteHead(remote: string): string | null {
    if (!isGitName(remote)) return null;
    const text = readText(join(this.#common, 'refs', 'remotes', remote, 'HEAD'))?.trim() ?? '';
    const name = /^ref: refs\/remotes\/(\S+)$/.exec(text)?.[1];
    return name && isGitName(name) && this.tryResolve(name) ? name : null;
  }

  /**
   * The newest commit that two branches share, where their work parted. Both histories are walked
   * at once, newest first, so only the commits since then are read.
   */
  mergeBase(a: string, b: string): string | null {
    let found: string | null = null;
    this.#paint(
      [
        [a, 1],
        [b, 2],
      ],
      (commit, flag) => {
        if (flag === 3) found = commit.id;
        return found !== null;
      },
    );
    return found;
  }

  commits(from: string | null, to: string, limit: number): CommitObject[] {
    // 1: reached from `to`. 2: reached from `from`, so not wanted.
    const found: CommitObject[] = [];
    const flags = this.#paint(
      from
        ? [
            [to, 1],
            [from, 2],
          ]
        : [[to, 1]],
      (commit, flag, rest) => {
        if (flag === 1) found.push(commit);
        return rest().every((item) => item & 2) || found.length > 4 * limit;
      },
    );
    return found
      .filter((commit) => flags.get(commit.id) === 1)
      .slice(0, limit)
      .reverse();
  }

  /**
   * Walk history from some commits at once, newest first, passing each one's marks on to its
   * parents. A commit that gains a mark after it was visited is visited again, so commits made in
   * the same second come out right. `visit` returns true to stop.
   */
  #paint(
    starts: readonly (readonly [string, number])[],
    visit: (commit: CommitObject, flag: number, rest: () => number[]) => boolean,
  ): Map<string, number> {
    const flags = new Map<string, number>();
    const queue: CommitObject[] = [];
    const queued = new Set<string>();
    const mark = (id: string, flag: number) => {
      const known = flags.get(id);
      if (known !== undefined && (known | flag) === known) return;
      // A shallow clone ends somewhere.
      if (known === undefined && !this.#has(id)) return;
      flags.set(id, (known ?? 0) | flag);
      if (!queued.has(id)) {
        queued.add(id);
        queue.push(this.commit(id));
      }
    };
    for (const [id, flag] of starts) mark(id, flag);
    const rest = () => queue.map((item) => flags.get(item.id) ?? 0);
    for (let visited = 0; queue.length > 0 && visited < MAX_COMMITS; visited++) {
      const next = takeNewest(queue);
      queued.delete(next.id);
      const flag = flags.get(next.id) ?? 0;
      for (const parent of next.parents) mark(parent, flag);
      if (visit(next, flag, rest)) break;
    }
    return flags;
  }

  commit(id: string): CommitObject {
    const known = this.#commits.get(id);
    if (known) return known;
    const object = this.#read(id);
    if (object.type !== 'commit') throw new LinieError(`Object ${id} is not a commit`);
    const commit = parseCommit(id, object.data);
    if (this.#commits.size < MAX_COMMITS) this.#commits.set(id, commit);
    return commit;
  }

  /** Files that differ between two commits. Folders with the same id are not opened. */
  *changes(from: string, to: string): Generator<GitChange> {
    yield* this.#compare(this.#treeOf(from), this.#treeOf(to), '');
  }

  *files(commit: string): Generator<GitFile> {
    yield* this.#walk(this.#treeOf(commit), '');
  }

  fileAt(commit: string, path: string): GitFile | null {
    let tree = this.#treeOf(commit);
    const names = path.split('/');
    for (const [index, name] of names.entries()) {
      const item = this.#readTree(tree).find((entry) => entry.name === name);
      if (!item) return null;
      if (index === names.length - 1) {
        return item.kind === 'folder' ? null : { path, id: item.id, kind: item.kind };
      }
      if (item.kind !== 'folder') return null;
      tree = item.id;
    }
    return null;
  }

  readFile(id: string): Buffer {
    const object = this.#read(id);
    if (object.type !== 'blob') throw new LinieError(`Object ${id} is not a file`);
    return object.data;
  }

  *#walk(tree: string, parent: string): Generator<GitFile> {
    for (const item of this.#readTree(tree)) {
      const path = parent + item.name;
      if (item.kind === 'folder') yield* this.#walk(item.id, `${path}/`);
      else yield { path, id: item.id, kind: item.kind };
    }
  }

  *#compare(from: string | null, to: string | null, parent: string): Generator<GitChange> {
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
    return this.commit(commit).tree;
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
      const name = data.toString('utf8', space + 1, end);
      // Git refuses such names too. One that leaves the folder must not reach the store.
      if (name === '' || name === '.' || name === '..' || name.includes('/')) {
        throw new LinieError(`Folder ${id} is damaged`);
      }
      entries.push({
        name,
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

  #readRef(name: string, depth = 0): string | null {
    if (depth > 5 || !isGitName(name)) return null;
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

/** The remotes that a settings file names, with their addresses. */
export function readRemotes(config: string): GitRemote[] {
  const remotes = new Map<string, string>();
  for (const setting of readGitConfig(config)) {
    if (setting.section === 'remote' && setting.key === 'url' && setting.value) {
      if (!remotes.has(setting.subsection)) remotes.set(setting.subsection, setting.value);
    }
  }
  return [...remotes].map(([name, url]) => ({ name, url }));
}

/** Loose refs under a folder, by their full name, with what each file says. */
function* looseRefs(folder: string, prefix: string, depth = 0): Generator<[string, string]> {
  if (depth > 10) return;
  let names: string[] = [];
  try {
    names = readdirSync(folder).slice(0, MAX_REFS);
  } catch {
    return;
  }
  for (const name of names) {
    const path = join(folder, name);
    const isFolder = statSync(path, { throwIfNoEntry: false })?.isDirectory();
    if (isFolder) yield* looseRefs(path, `${prefix}${name}/`, depth + 1);
    else yield [`${prefix}${name}`, readText(path)?.trim() ?? ''];
  }
}

/** The newest of the commits in a queue, taken out of it. */
function takeNewest(queue: CommitObject[]): CommitObject {
  let best = 0;
  for (let index = 1; index < queue.length; index++) {
    if ((queue[index] as CommitObject).time > (queue[best] as CommitObject).time) best = index;
  }
  return queue.splice(best, 1)[0] as CommitObject;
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
      throw new UnsupportedRepositoryError('The git repository has a pack that Linie cannot read');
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

function readBytes(path: string): Buffer | null {
  try {
    return readFileSync(path);
  } catch {
    return null;
  }
}
