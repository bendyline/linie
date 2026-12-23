import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  type Commit,
  GIT_LIMITS,
  GIT_TEXT_CHARS,
  type GitHubRepository,
  LinieError,
  type NetworkRequest,
  type PullRequest,
} from '@bendyline/linie';
import { z } from 'zod';
import { MESSAGE_CHARS, subjectOf } from '../git/source.ts';
import type { RunProgram } from '../programs/run.ts';
import type { CommitMessage } from '../wording/messages.ts';

const TIMEOUT_MS = 60_000;
const MAX_ANSWER_BYTES = 50_000_000;
/** Larger files are listed as not read. */
export const MAX_PULLED_FILE_BYTES = 20_000_000;
const SHA = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/);
const text = (limit = GIT_TEXT_CHARS) => z.string().transform((value) => value.slice(0, limit));

const UserSchema = z.object({ login: text(100) });

const PullSchema = z.object({
  number: z.number().int().min(1),
  title: text(),
  user: z.object({ login: text(100) }).nullable(),
  draft: z.boolean().optional(),
  updated_at: z.string(),
  head: z.object({ sha: SHA, ref: text(250) }),
  base: z.object({ sha: SHA, ref: text(250) }),
  changed_files: z.number().int().min(0).optional(),
  state: z.enum(['open', 'closed']).optional(),
});

const CompareSchema = z.object({ merge_base_commit: z.object({ sha: SHA }) });

const PullFileSchema = z.object({
  filename: z.string().min(1).max(4096),
  status: z.enum(['added', 'removed', 'modified', 'renamed', 'copied', 'changed', 'unchanged']),
  previous_filename: z.string().min(1).max(4096).optional(),
});
export type PullFile = z.infer<typeof PullFileSchema>;

const ContentSchema = z.object({
  type: z.enum(['file', 'symlink', 'submodule', 'dir']),
  size: z.number().int().min(0),
  sha: SHA,
  content: z.string().optional(),
  encoding: z.string().optional(),
});

const BlobSchema = z.object({ content: z.string(), encoding: z.string(), size: z.number().int() });

const PullCommitSchema = z.object({
  sha: SHA,
  commit: z.object({
    author: z.object({ name: text(), date: z.string() }).nullable(),
    message: z.string(),
  }),
});

/** A file as it is at one commit on GitHub. */
export type PulledFile =
  | { kind: 'file'; content: Buffer }
  | { kind: 'link' | 'submodule' | 'missing' }
  | { kind: 'too-large'; size: number };

export interface PullRequestDetail extends PullRequest {
  baseCommit: string;
  changedFiles: number;
}

export interface GitHubOptions {
  /** The `gh` that the user allowed. */
  program: string;
  /** Linie's data directory. `gh` starts in an empty folder there. */
  home: string;
  run: RunProgram;
  /** Writes a line of the network log. */
  log: (entry: Omit<NetworkRequest, 'time'>) => void;
}

/**
 * Reads from GitHub through `gh`, which keeps the sign-in. Every request is a GET that Linie
 * builds here, names its server and repository, and is a line in the network log. `gh` starts in
 * an empty folder, so it looks for no repository around it, and the address has no braces for it
 * to fill in.
 */
export class GitHub {
  readonly #options: GitHubOptions;
  readonly #empty: string;
  readonly #users = new Map<string, string>();
  readonly program: string;
  /** Pull requests that were closed when Linie last asked, as `host/owner/repo#number`. */
  readonly closed = new Set<string>();

  constructor(options: GitHubOptions) {
    this.#options = options;
    this.program = options.program;
    this.#empty = join(options.home, 'programs', 'empty');
    mkdirSync(this.#empty, { recursive: true });
  }

  /** Who `gh` is signed in as on a server. */
  async user(host: string): Promise<string> {
    const known = this.#users.get(host);
    if (known) return known;
    const { login } = UserSchema.parse(await this.#get(host, 'user', 'Who gh is signed in as'));
    this.#users.set(host, login);
    return login;
  }

  async pullRequests(repository: GitHubRepository): Promise<PullRequest[]> {
    const answer = await this.#get(
      repository.host,
      `${base(repository)}/pulls?state=open&sort=updated&direction=desc&per_page=50`,
      'Open pull requests',
    );
    return z.array(PullSchema).parse(answer).map(toPullRequest);
  }

  async pullRequest(repository: GitHubRepository, number: number): Promise<PullRequestDetail> {
    const answer = await this.#get(
      repository.host,
      `${base(repository)}/pulls/${number}`,
      `Pull request ${number}`,
    );
    const pull = PullSchema.parse(answer);
    const key = pullKey(repository, number);
    if (pull.state === 'closed') this.closed.add(key);
    else this.closed.delete(key);
    return {
      ...toPullRequest(pull),
      baseCommit: pull.base.sha,
      changedFiles: pull.changed_files ?? 0,
    };
  }

  /** Where the branch of a pull request parted from its base, as GitHub compares them. */
  async mergeBase(
    repository: GitHubRepository,
    baseCommit: string,
    headCommit: string,
  ): Promise<string> {
    const answer = await this.#get(
      repository.host,
      `${base(repository)}/compare/${baseCommit}...${headCommit}?per_page=1`,
      'Where a pull request parted from its base',
    );
    return CompareSchema.parse(answer).merge_base_commit.sha;
  }

  async changedFiles(
    repository: GitHubRepository,
    number: number,
    count: number,
  ): Promise<PullFile[]> {
    const files: PullFile[] = [];
    const pages = Math.min(Math.ceil(count / 100), Math.ceil(GIT_LIMITS.pullRequestFiles / 100));
    for (let page = 1; page <= Math.max(pages, 1); page++) {
      const answer = await this.#get(
        repository.host,
        `${base(repository)}/pulls/${number}/files?per_page=100&page=${page}`,
        `Files that pull request ${number} changes`,
      );
      const items = z.array(PullFileSchema).parse(answer);
      files.push(...items);
      if (items.length < 100) break;
    }
    return files;
  }

  /** Commits of a pull request, oldest first. GitHub lists at most 250. */
  async commits(repository: GitHubRepository, number: number): Promise<Commit[]> {
    return (await this.#pullCommits(repository, number)).map(({ sha, commit }) => ({
      id: sha,
      author: commit.author?.name ?? '',
      time: Date.parse(commit.author?.date ?? '') || 0,
      subject: subjectOf(commit.message),
    }));
  }

  /** What those commits say. Only the wording check reads this, and no model ever does. */
  async commitMessages(repository: GitHubRepository, number: number): Promise<CommitMessage[]> {
    return (await this.#pullCommits(repository, number)).map(({ sha, commit: { message } }) => ({
      id: sha,
      subject: subjectOf(message),
      message: message.slice(0, MESSAGE_CHARS),
    }));
  }

  async #pullCommits(
    repository: GitHubRepository,
    number: number,
  ): Promise<z.infer<typeof PullCommitSchema>[]> {
    const commits: z.infer<typeof PullCommitSchema>[] = [];
    for (let page = 1; page <= 3; page++) {
      const answer = await this.#get(
        repository.host,
        `${base(repository)}/pulls/${number}/commits?per_page=100&page=${page}`,
        `Commits of pull request ${number}`,
      );
      const items = z.array(PullCommitSchema).parse(answer);
      commits.push(...items);
      if (items.length < 100) break;
    }
    return commits;
  }

  /** A file as it is at a commit. */
  async fileAt(repository: GitHubRepository, path: string, commit: string): Promise<PulledFile> {
    const encoded = path.split('/').map(encodeURIComponent).join('/');
    let answer: unknown;
    try {
      answer = await this.#get(
        repository.host,
        `${base(repository)}/contents/${encoded}?ref=${commit}`,
        'A file of a pull request',
      );
    } catch (error) {
      if (error instanceof GitHubError && error.status === 404) return { kind: 'missing' };
      throw error;
    }
    if (Array.isArray(answer)) return { kind: 'missing' };
    const item = ContentSchema.parse(answer);
    if (item.type === 'symlink') return { kind: 'link' };
    if (item.type === 'submodule') return { kind: 'submodule' };
    if (item.type === 'dir') return { kind: 'missing' };
    if (item.size > MAX_PULLED_FILE_BYTES) return { kind: 'too-large', size: item.size };
    if (item.encoding === 'base64' && item.content !== undefined) {
      return { kind: 'file', content: Buffer.from(item.content, 'base64') };
    }
    // GitHub sends files above one megabyte only as blobs.
    const blob = BlobSchema.parse(
      await this.#get(
        repository.host,
        `${base(repository)}/git/blobs/${item.sha}`,
        'A large file of a pull request',
      ),
    );
    if (blob.encoding !== 'base64')
      throw new LinieError(`GitHub sent ${path} in a form Linie cannot read`);
    return { kind: 'file', content: Buffer.from(blob.content, 'base64') };
  }

  async #get(host: string, endpoint: string, why: string): Promise<unknown> {
    if (/[{}\s]/.test(endpoint) || endpoint.startsWith('/') || endpoint.startsWith('graphql')) {
      throw new Error(`Linie does not ask GitHub for ${endpoint}`);
    }
    const { program, run, log } = this.#options;
    const url = `https://${apiHost(host)}/${endpoint}`;
    const entry = { method: 'GET', url, why: `${why}, through gh` };
    let answer: { status: number | null; body: Buffer; said: string };
    try {
      const result = await run({
        program,
        args: ['api', '--hostname', host, '--method', 'GET', '--include', endpoint],
        env: ghEnvironment(this.#empty),
        cwd: this.#empty,
        timeoutMs: TIMEOUT_MS,
        maxOutputBytes: MAX_ANSWER_BYTES,
      });
      answer = readAnswer(result.stdout, result.stderr);
    } catch (error) {
      log({ ...entry, result: error instanceof Error ? error.message : String(error), bytes: 0 });
      throw new LinieError(
        `gh could not ask GitHub: ${error instanceof Error ? error.message : error}`,
      );
    }
    const { status, body, said } = answer;
    log({
      ...entry,
      result: status === null ? said || 'no answer' : String(status),
      bytes: body.length,
    });
    if (status === null) {
      if (/gh auth login/.test(said)) {
        throw new LinieError(
          `gh is not signed in to ${host}. In a terminal, run: gh auth login --hostname ${host}`,
        );
      }
      throw new LinieError(`gh could not ask GitHub${said ? `: ${said}` : ''}`);
    }
    if (status < 200 || status > 299) throw new GitHubError(status, host);
    try {
      return JSON.parse(body.toString('utf8'));
    } catch {
      throw new LinieError(`${host} gave an answer that Linie cannot read`);
    }
  }
}

export class GitHubError extends LinieError {
  readonly status: number;

  constructor(status: number, host: string) {
    super(
      status === 404
        ? `${host} has no such repository or pull request, or the sign-in of gh may not read it`
        : status === 401
          ? `gh's sign-in to ${host} is no longer valid. In a terminal, run: gh auth login --hostname ${host}`
          : status === 403 || status === 429
            ? `${host} refused the request. It may allow more later.`
            : `${host} answered ${status}`,
    );
    this.status = status;
  }
}

/** The status and body that `gh api --include` writes. Null status when GitHub was not reached. */
export function readAnswer(
  stdout: Buffer,
  stderr: string,
): { status: number | null; body: Buffer; said: string } {
  const said = stderr.trim().split('\n')[0]?.slice(0, 300) ?? '';
  const status = /^HTTP\/[\d.]+ (\d{3})/.exec(stdout.subarray(0, 64).toString('latin1'));
  if (!status) return { status: null, body: Buffer.alloc(0), said };
  const crlf = stdout.indexOf('\r\n\r\n');
  const lf = stdout.indexOf('\n\n');
  const end =
    crlf !== -1 && (lf === -1 || crlf < lf) ? crlf + 4 : lf !== -1 ? lf + 2 : stdout.length;
  return { status: Number(status[1]), body: stdout.subarray(end), said };
}

export function pullKey({ host, owner, repo }: GitHubRepository, number: number): string {
  return `${host}/${owner}/${repo}#${number}`;
}

function base({ owner, repo }: GitHubRepository): string {
  return `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

function apiHost(host: string): string {
  return host === 'github.com' ? 'api.github.com' : `api.${host}`;
}

function toPullRequest(pull: z.infer<typeof PullSchema>): PullRequest {
  return {
    number: pull.number,
    title: pull.title,
    author: pull.user?.login ?? '',
    head: pull.head.ref,
    base: pull.base.ref,
    headCommit: pull.head.sha,
    draft: pull.draft ?? false,
    updatedAt: Date.parse(pull.updated_at) || 0,
  };
}

/** What `gh` needs to find its sign-in and the network, and nothing that changes where it asks. */
export function ghEnvironment(empty: string): Record<string, string> {
  const keep = [
    'HOME',
    'USER',
    'LOGNAME',
    'PATH',
    'TMPDIR',
    'XDG_CONFIG_HOME',
    'XDG_STATE_HOME',
    'XDG_DATA_HOME',
    'GH_CONFIG_DIR',
    'GH_TOKEN',
    'GITHUB_TOKEN',
    'GH_ENTERPRISE_TOKEN',
    'GITHUB_ENTERPRISE_TOKEN',
    'HTTPS_PROXY',
    'https_proxy',
    'HTTP_PROXY',
    'http_proxy',
    'NO_PROXY',
    'no_proxy',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    'APPDATA',
    'LOCALAPPDATA',
    'USERPROFILE',
    'SYSTEMROOT',
    'PROGRAMDATA',
  ];
  const environment: Record<string, string> = {};
  for (const name of keep) {
    const value = process.env[name];
    if (value !== undefined) environment[name] = value;
  }
  return {
    ...environment,
    GH_PROMPT_DISABLED: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
    GH_NO_EXTENSION_UPDATE_NOTIFIER: '1',
    GH_SPINNER_DISABLED: '1',
    GH_PAGER: '',
    NO_COLOR: '1',
    // If gh looked for a repository after all, it would find none above its empty folder.
    GIT_CEILING_DIRECTORIES: empty,
  };
}
