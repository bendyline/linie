import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { type GitBranch, LinieError } from '@bendyline/linie';
import { MAX_COMPARED_BYTES } from './limits.ts';
import { type GitLocation, readText } from './locate.ts';
import { readRemotes } from './repository.ts';
import { settingsThatRun } from './settings-check.ts';
import {
  type CommitObject,
  type GitChange,
  type GitFile,
  type GitRemote,
  type GitSource,
  isGitName,
  parseCommit,
} from './source.ts';

/** The only commands Linie gives git. Each reads, and none of them changes anything. */
const COMMANDS = new Set([
  'for-each-ref',
  'rev-parse',
  'merge-base',
  'rev-list',
  'diff-tree',
  'cat-file',
  'ls-tree',
  'symbolic-ref',
]);

/** Settings given on the command line win over the repository's own. */
const OVERRIDES = [
  'core.fsmonitor=false',
  'core.pager=cat',
  'core.sshCommand=false',
  'core.askPass=',
  'core.alternateRefsCommand=',
  'core.untrackedCache=false',
  'credential.helper=',
  'protocol.allow=never',
  'gc.auto=0',
  'maintenance.auto=false',
  'diff.external=',
];

const TIMEOUT_MS = 120_000;
const ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

export interface GitProgramOptions {
  /** The git that the user allowed. */
  program: string;
  /** Linie's data directory. Git starts in an empty folder there. */
  home: string;
  /** Only tests turn the check of the repository's settings off, to prove the second line holds. */
  checkSettings?: boolean;
}

/**
 * Reads a repository with the `git` program, where the user allowed it and Linie's own reader
 * cannot: for SHA-256 object names, and branches in a reftable. Git gets a fixed list of commands
 * that read, without a shell, without the user's settings and without a way to the network. It
 * does not run at all where the repository's own settings start a program.
 */
export class GitProgram implements GitSource {
  readonly location: GitLocation;
  readonly hash: 'sha1' | 'sha256';
  readonly readBy = 'git';
  readonly #program: string;
  readonly #empty: string;
  readonly #files = new Map<string, Buffer>();

  constructor(location: GitLocation, options: GitProgramOptions) {
    if (options.checkSettings !== false) {
      const runs = settingsThatRun(location);
      if (runs.length > 0) {
        throw new LinieError(
          `Git does not run in this repository, because a setting there would start a program: ${runs[0]}`,
        );
      }
    }
    this.location = location;
    this.#program = options.program;
    this.#empty = join(options.home, 'programs', 'empty');
    mkdirSync(this.#empty, { recursive: true });
    const format = this.#git(['rev-parse', '--show-object-format']).toString().trim();
    this.hash = format === 'sha256' ? 'sha256' : 'sha1';
  }

  close(): void {
    this.#files.clear();
  }

  branch(): string | null {
    const name = this.#text(['symbolic-ref', '--quiet', 'HEAD'], true);
    return /^refs\/heads\/(\S+)$/.exec(name ?? '')?.[1] ?? null;
  }

  resolve(name: string): string {
    const id = this.tryResolve(name);
    if (!id) throw new LinieError(`There is no branch, tag or commit named "${name}"`);
    return id;
  }

  tryResolve(name: string): string | null {
    if (!ID.test(name) && !isGitName(name)) return null;
    const id = this.#text(
      ['rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`],
      true,
    );
    return id && ID.test(id) ? id : null;
  }

  branches(limit: number): GitBranch[] {
    const format = '--format=%(refname)%00%(objectname)%00%(symref)';
    const text =
      this.#text(['for-each-ref', `--count=${limit * 2}`, format, 'refs/heads', 'refs/remotes']) ??
      '';
    const branches: GitBranch[] = [];
    for (const line of text.split('\n')) {
      const [ref = '', commit = '', symbolic = ''] = line.split('\0');
      const match = /^refs\/(heads|remotes)\/(.+)$/.exec(ref);
      if (!match || symbolic || !ID.test(commit)) continue;
      branches.push({ name: match[2] as string, remote: match[1] === 'remotes', commit });
    }
    return branches.slice(0, limit);
  }

  remotes(): GitRemote[] {
    return readRemotes(readText(join(this.location.common, 'config')) ?? '');
  }

  remoteHead(remote: string): string | null {
    if (!isGitName(remote)) return null;
    const ref = this.#text(['symbolic-ref', '--quiet', `refs/remotes/${remote}/HEAD`], true);
    const name = /^refs\/remotes\/(\S+)$/.exec(ref ?? '')?.[1];
    return name && this.tryResolve(name) ? name : null;
  }

  mergeBase(a: string, b: string): string | null {
    const id = this.#text(['merge-base', '--end-of-options', this.#id(a), this.#id(b)], true);
    return id && ID.test(id) ? id : null;
  }

  commits(from: string | null, to: string, limit: number): CommitObject[] {
    const range = from ? [this.#id(to), `^${this.#id(from)}`] : [this.#id(to)];
    const text =
      this.#text(['rev-list', `--max-count=${limit}`, '--end-of-options', ...range]) ?? '';
    const ids = text
      .split('\n')
      .filter((id) => ID.test(id))
      .reverse();
    return this.#objects(ids).map(([id, object]) => {
      if (object.type !== 'commit') throw new LinieError(`Object ${id} is not a commit`);
      return parseCommit(id, object.data);
    });
  }

  commit(id: string): CommitObject {
    const [found] = this.#objects([this.#id(id)]);
    if (found?.[1].type !== 'commit') throw new LinieError(`Object ${id} is not a commit`);
    return parseCommit(id, found[1].data);
  }

  *changes(from: string, to: string): Generator<GitChange> {
    const args = [
      'diff-tree',
      '-r',
      '-z',
      '--raw',
      '--no-abbrev',
      '--no-renames',
      '--no-ext-diff',
      '--no-textconv',
    ];
    const parts = this.#git([...args, '--end-of-options', this.#id(from), this.#id(to)])
      .toString('utf8')
      .split('\0');
    for (let at = 0; at + 1 < parts.length; at += 2) {
      const meta = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) [A-Z]/.exec(parts[at] as string);
      const path = parts[at + 1] as string;
      if (!meta) continue;
      const side = (mode: string, id: string): GitFile | undefined =>
        /^0+$/.test(id) ? undefined : { path, id, kind: kindOf(mode) };
      const was = side(meta[1] as string, meta[3] as string);
      const is = side(meta[2] as string, meta[4] as string);
      yield { path, ...(was && { from: was }), ...(is && { to: is }) };
    }
  }

  *files(commit: string): Generator<GitFile> {
    yield* this.#tree(['-r', '--full-tree', '--end-of-options', this.#id(commit)]);
  }

  fileAt(commit: string, path: string): GitFile | null {
    for (const file of this.#tree([
      '--full-tree',
      '--end-of-options',
      this.#id(commit),
      '--',
      path,
    ])) {
      if (file.path === path) return file;
    }
    return null;
  }

  readFile(id: string): Buffer {
    const known = this.#files.get(id);
    if (known) return known;
    const [found] = this.#objects([this.#id(id)]);
    if (found?.[1].type !== 'blob') throw new LinieError(`Object ${id} is not a file`);
    return found[1].data;
  }

  /** Read many files with one start of git. */
  prefetch(ids: readonly string[]): void {
    const wanted = ids.filter((id) => !this.#files.has(id));
    for (const [id, object] of this.#objects(wanted.map((id) => this.#id(id)))) {
      if (object.type === 'blob') this.#files.set(id, object.data);
    }
  }

  *#tree(args: string[]): Generator<GitFile> {
    const text = this.#git(['ls-tree', '-z', ...args]).toString('utf8');
    for (const entry of text.split('\0')) {
      const match = /^(\d{6}) (blob|commit|tree) ([0-9a-f]+)\t(.+)$/s.exec(entry);
      if (match && match[2] !== 'tree') {
        yield {
          path: match[4] as string,
          id: match[3] as string,
          kind: kindOf(match[1] as string),
        };
      }
    }
  }

  /** Objects by id, as `git cat-file --batch` gives them. Missing ones are left out. */
  #objects(ids: readonly string[]): [string, { type: string; data: Buffer }][] {
    if (ids.length === 0) return [];
    const output = this.#git(['cat-file', '--batch'], Buffer.from(`${ids.join('\n')}\n`));
    const found: [string, { type: string; data: Buffer }][] = [];
    for (let at = 0; at < output.length; ) {
      const end = output.indexOf(0x0a, at);
      if (end === -1) break;
      const header = output.toString('latin1', at, end).split(' ');
      at = end + 1;
      if (header[1] === 'missing' || header.length !== 3) continue;
      const size = Number(header[2]);
      if (!Number.isSafeInteger(size) || at + size > output.length) {
        throw new LinieError('git gave an answer that Linie cannot read');
      }
      found.push([
        header[0] as string,
        { type: header[1] as string, data: output.subarray(at, at + size) },
      ]);
      at += size + 1;
    }
    return found;
  }

  #id(name: string): string {
    if (ID.test(name)) return name;
    return this.resolve(name);
  }

  #text(args: string[], quiet = false): string | null {
    try {
      return this.#git(args).toString('utf8').trim();
    } catch (error) {
      if (quiet) return null;
      throw error;
    }
  }

  #git(args: readonly string[], input?: Buffer): Buffer {
    const command = args[0] ?? '';
    if (!COMMANDS.has(command)) throw new Error(`Linie does not give git the command ${command}`);
    const result = spawnSync(
      this.#program,
      [
        '--no-pager',
        '--no-replace-objects',
        '--literal-pathspecs',
        '--no-optional-locks',
        ...OVERRIDES.flatMap((setting) => ['-c', setting]),
        '-c',
        `core.hooksPath=${join(this.#empty, 'no-hooks')}`,
        `--git-dir=${this.location.folder}`,
        ...args,
      ],
      {
        cwd: this.#empty,
        env: gitEnvironment(this.#empty),
        input,
        maxBuffer: MAX_COMPARED_BYTES + 1_000_000,
        timeout: TIMEOUT_MS,
        windowsHide: true,
        shell: false,
      },
    );
    if (result.error) throw new LinieError(`git could not run: ${result.error.message}`);
    if (result.status !== 0) {
      const said = result.stderr.toString('utf8').trim().split('\n')[0]?.slice(0, 300);
      throw new LinieError(`git could not read the repository${said ? `: ${said}` : ''}`);
    }
    return result.stdout;
  }
}

/** Only what git needs, and switches that keep it from the network and the user's settings. */
export function gitEnvironment(empty: string): Record<string, string> {
  const keep = ['PATH', 'SYSTEMROOT', 'TMPDIR', 'TEMP', 'TMP'];
  const environment: Record<string, string> = {};
  for (const name of keep) {
    const value = process.env[name];
    if (value !== undefined) environment[name] = value;
  }
  return {
    ...environment,
    HOME: empty,
    XDG_CONFIG_HOME: empty,
    LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(empty, 'no-config'),
    GIT_ATTR_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_NO_LAZY_FETCH: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_PROTOCOL_FROM_USER: '0',
    GIT_ALLOW_PROTOCOL: '',
    GIT_CEILING_DIRECTORIES: empty,
  };
}

function kindOf(mode: string): GitFile['kind'] {
  if (mode === '120000') return 'link';
  if (mode === '160000') return 'submodule';
  return 'file';
}
