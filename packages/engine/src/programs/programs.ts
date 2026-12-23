import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  type GitHubRepository,
  type GitState,
  LinieError,
  type NetworkRequest,
  type Program,
  type Settings,
} from '@bendyline/linie';
import { openGit, readGitState } from '../git/open.ts';
import { gitEnvironment } from '../git/program.ts';
import type { GitSource } from '../git/source.ts';
import { GitHub, pullKey } from '../github/gh.ts';
import { findProgram, isProgram } from './find.ts';
import type { RunProgram } from './run.ts';

/** Older versions lack switches that keep git from the network and from changing anything. */
const MIN_GIT = [2, 30];

export interface ProgramsOptions {
  home: string;
  settings: () => Settings;
  run: RunProgram;
  log: (entry: Omit<NetworkRequest, 'time'>) => void;
  find?: ((program: Program) => string | null) | undefined;
}

const SETTING = { gh: 'github', git: 'git' } as const;

/**
 * The programs Linie runs only once the user allowed them: `gh` to read from GitHub, and `git` to
 * read repositories that Linie's own reader cannot. Each runs from the path the user agreed to,
 * and from nowhere else.
 */
export class Programs {
  readonly #options: ProgramsOptions;
  /** Kept, so that it remembers who is signed in and which pull requests closed. */
  #github: GitHub | null = null;

  constructor(options: ProgramsOptions) {
    this.#options = options;
  }

  /** Where a program is, to show the user before they agree. Runs nothing. */
  find(program: Program): string | null {
    return (this.#options.find ?? findProgram)(program);
  }

  /** The path the user agreed to, if the program is still there. */
  allowed(program: Program): string {
    const consent = this.#options.settings()[SETTING[program]];
    if (!consent) {
      throw new LinieError(
        program === 'gh'
          ? 'Linie may not use gh yet. Connect GitHub in the Git view, or run: linie github connect'
          : 'Linie may not run git yet. Allow it in the Git view, or run: linie git allow',
      );
    }
    if (!isProgram(consent.path)) {
      throw new LinieError(
        `${program} is no longer at ${consent.path}. Allow it again where it is now.`,
      );
    }
    return consent.path;
  }

  /** Check that a program found where the user agreed to it works, before Linie records that. */
  async check(program: Program, path: string): Promise<string | null> {
    if (path !== this.find(program)) throw new LinieError(`${program} is not at ${path}`);
    if (program === 'gh') return null;
    const empty = this.emptyFolder();
    const result = spawnSync(path, ['--version'], {
      cwd: empty,
      env: gitEnvironment(empty),
      timeout: 10_000,
      windowsHide: true,
      shell: false,
    });
    const version = /git version (\d+)\.(\d+)/.exec(result.stdout?.toString() ?? '');
    if (!version) throw new LinieError(`${path} does not answer as git does`);
    const [major, minor] = [Number(version[1]), Number(version[2])];
    if (
      major < (MIN_GIT[0] as number) ||
      (major === MIN_GIT[0] && minor < (MIN_GIT[1] as number))
    ) {
      throw new LinieError(
        `Linie needs git ${MIN_GIT.join('.')} or later, and ${path} is ${major}.${minor}`,
      );
    }
    return `${major}.${minor}`;
  }

  /** Opens a repository with Linie's reader, or with git where the user allowed it. */
  openGit(folder: string): GitSource {
    const allowed = this.#options.settings().git !== null;
    return openGit(
      folder,
      allowed ? () => ({ program: this.allowed('git'), home: this.#options.home }) : null,
    );
  }

  /** What the Git view shows about the repository of a folder. Sends nothing. */
  gitState(folder: string): GitState | null {
    return readGitState(folder, (path) => this.openGit(path));
  }

  github(): GitHub {
    const { home, run, log } = this.#options;
    const program = this.allowed('gh');
    if (this.#github?.program !== program) this.#github = new GitHub({ program, home, run, log });
    return this.#github;
  }

  /** Whether a pull request was closed when Linie last asked. Asks nothing. */
  isClosed(repository: GitHubRepository, number: number): boolean {
    return this.#github?.closed.has(pullKey(repository, number)) ?? false;
  }

  emptyFolder(): string {
    const folder = join(this.#options.home, 'programs', 'empty');
    mkdirSync(folder, { recursive: true });
    return folder;
  }
}
