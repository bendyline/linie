import { createHash } from 'node:crypto';
import type { RunProgram, RunRequest } from '../programs/run.ts';

/** The files of one commit, by path. */
export type FakeFiles = Record<string, string>;

export interface FakePullRequest {
  number: number;
  title: string;
  author: string;
  head: string;
  base: string;
  /** Oldest first. The last is the head of the pull request. */
  commits: { files: FakeFiles; message?: string; author?: string }[];
  /** Where its branch parted from the base. */
  parted: FakeFiles;
}

interface FakeCommit {
  sha: string;
  files: FakeFiles;
  message: string;
  author: string;
}

/**
 * GitHub as `gh api` shows it, for tests. It answers only the requests Linie makes, and records
 * each, so a test can check that every one was a GET that named its server, from an empty folder.
 */
export class FakeGitHub {
  readonly requests: RunRequest[] = [];
  login = 'octocat';
  signedIn = true;
  readonly #pulls = new Map<string, FakePullRequest[]>();
  readonly #commits = new Map<string, FakeCommit>();

  add(owner: string, repo: string, pull: FakePullRequest): void {
    const key = `${owner}/${repo}`;
    this.#pulls.set(key, [...(this.#pulls.get(key) ?? []), pull]);
    // Known at once, so that a fake `gh` that starts afresh for each request answers alike.
    this.#pull(pull);
  }

  run: RunProgram = async (request) => {
    this.requests.push(request);
    const [command, ...rest] = request.args;
    const option = (name: string) => rest[rest.indexOf(name) + 1];
    if (command !== 'api' || option('--method') !== 'GET' || !rest.includes('--include')) {
      return { code: 1, stdout: Buffer.alloc(0), stderr: 'unknown command' };
    }
    if (!this.signedIn) {
      return {
        code: 4,
        stdout: Buffer.alloc(0),
        stderr: 'To get started with GitHub CLI, please run:  gh auth login',
      };
    }
    const endpoint = rest.at(-1) ?? '';
    const answer = this.#answer(endpoint);
    const head = `HTTP/2.0 ${answer.status} ${answer.status === 200 ? 'OK' : 'Not Found'}\r\nContent-Type: application/json\r\n\r\n`;
    return {
      code: answer.status === 200 ? 0 : 1,
      stdout: Buffer.from(head + JSON.stringify(answer.body)),
      stderr: answer.status === 200 ? '' : `gh: Not Found (HTTP ${answer.status})`,
    };
  };

  #answer(endpoint: string): { status: number; body: unknown } {
    const url = new URL(endpoint, 'https://api.example/');
    const parts = url.pathname.slice(1).split('/').map(decodeURIComponent);
    if (parts[0] === 'user') return ok({ login: this.login });
    const [, owner, repo, kind, ...more] = parts;
    const pulls = this.#pulls.get(`${owner}/${repo}`);
    if (parts[0] !== 'repos' || !pulls) return { status: 404, body: { message: 'Not Found' } };
    if (kind === 'pulls' && more.length === 0) return ok(pulls.map((pull) => this.#pull(pull)));
    if (kind === 'pulls') {
      const pull = pulls.find((item) => item.number === Number(more[0]));
      if (!pull) return { status: 404, body: { message: 'Not Found' } };
      if (more[1] === 'files')
        return ok(this.#files(pull, Number(url.searchParams.get('page') ?? 1)));
      if (more[1] === 'commits') {
        const page = Number(url.searchParams.get('page') ?? 1);
        return ok(
          this.#history(pull)
            .slice((page - 1) * 100, page * 100)
            .map((commit) => ({
              sha: commit.sha,
              commit: {
                author: { name: commit.author, date: '2026-12-01T10:00:00Z' },
                message: commit.message,
              },
            })),
        );
      }
      return ok({ ...(this.#pull(pull) as object), changed_files: this.#changed(pull).length });
    }
    if (kind === 'compare') {
      const head = (more[0] ?? '').split('...')[1];
      const pull = pulls.find((item) => this.#history(item).at(-1)?.sha === head);
      return pull
        ? ok({ merge_base_commit: { sha: this.#store(pull.parted, 'parted', '').sha } })
        : { status: 404, body: {} };
    }
    if (kind === 'contents') {
      const commit = this.#commits.get(url.searchParams.get('ref') ?? '');
      const path = more.join('/');
      const content = commit?.files[path];
      if (content === undefined) return { status: 404, body: { message: 'Not Found' } };
      const size = Buffer.byteLength(content);
      const sha = blob(content);
      return ok(
        size > 1_000_000
          ? { type: 'file', size, sha, content: '', encoding: 'none' }
          : {
              type: 'file',
              size,
              sha,
              content: Buffer.from(content).toString('base64'),
              encoding: 'base64',
            },
      );
    }
    if (kind === 'git' && more[0] === 'blobs') {
      for (const commit of this.#commits.values()) {
        for (const content of Object.values(commit.files)) {
          if (blob(content) === more[1]) {
            return ok({
              content: Buffer.from(content).toString('base64'),
              encoding: 'base64',
              size: content.length,
            });
          }
        }
      }
    }
    return { status: 404, body: { message: 'Not Found' } };
  }

  #pull(pull: FakePullRequest): unknown {
    const head = this.#history(pull).at(-1) as FakeCommit;
    return {
      number: pull.number,
      title: pull.title,
      user: { login: pull.author },
      draft: false,
      updated_at: '2026-12-01T10:00:00Z',
      head: { sha: head.sha, ref: pull.head },
      base: { sha: this.#store(pull.parted, 'parted', '').sha, ref: pull.base },
    };
  }

  #history(pull: FakePullRequest): FakeCommit[] {
    return pull.commits.map((commit, index) =>
      this.#store(
        commit.files,
        commit.message ?? `commit ${index + 1}`,
        commit.author ?? pull.author,
      ),
    );
  }

  #changed(pull: FakePullRequest): { filename: string; status: string }[] {
    const head = (this.#history(pull).at(-1) as FakeCommit).files;
    const paths = new Set([...Object.keys(pull.parted), ...Object.keys(head)]);
    return [...paths]
      .filter((path) => pull.parted[path] !== head[path])
      .sort()
      .map((filename) => ({
        filename,
        status:
          pull.parted[filename] === undefined
            ? 'added'
            : head[filename] === undefined
              ? 'removed'
              : 'modified',
      }));
  }

  #files(pull: FakePullRequest, page: number): unknown {
    return this.#changed(pull).slice((page - 1) * 100, page * 100);
  }

  #store(files: FakeFiles, message: string, author: string): FakeCommit {
    const sha = createHash('sha1')
      .update(JSON.stringify([files, message, author]))
      .digest('hex');
    const commit = { sha, files, message, author };
    this.#commits.set(sha, commit);
    return commit;
  }
}

function ok(body: unknown): { status: number; body: unknown } {
  return { status: 200, body };
}

function blob(content: string): string {
  return createHash('sha1')
    .update(`blob ${Buffer.byteLength(content)}\0${content}`)
    .digest('hex');
}
