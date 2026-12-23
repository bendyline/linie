import { join } from 'node:path';
import { GIT_LIMITS, type GitHubRepository, type GitState, LinieError } from '@bendyline/linie';
import { remoteRepository } from '../github/remote.ts';
import { type GitLocation, locateGit, readText } from './locate.ts';
import { GitProgram, type GitProgramOptions } from './program.ts';
import { GitRepository, readRemotes } from './repository.ts';
import { settingsThatRun } from './settings-check.ts';
import { type GitRemote, type GitSource, UnsupportedRepositoryError } from './source.ts';

/**
 * Open the repository a folder is in. Linie's own reader comes first. Git reads only what that
 * reader cannot, and only where the user allowed it.
 */
export function openGit(folder: string, git: (() => GitProgramOptions) | null): GitSource {
  try {
    return new GitRepository(folder);
  } catch (error) {
    if (!(error instanceof UnsupportedRepositoryError)) throw error;
    const location = locateGit(folder) as GitLocation;
    if (!git) {
      throw new UnsupportedRepositoryError(
        `${error.message}. Let git read it in the Git view, or run: linie git allow`,
      );
    }
    return new GitProgram(location, git());
  }
}

/** What the Git view needs to know about the repository of a folder, or null when it is in none. */
export function readGitState(folder: string, open: (folder: string) => GitSource): GitState | null {
  let location: GitLocation | null;
  try {
    location = locateGit(folder);
  } catch (error) {
    return unreadable(error, [], null);
  }
  if (!location) return null;
  const remotes = readRemotes(readText(join(location.common, 'config')) ?? '');
  let repository: GitSource;
  try {
    repository = open(folder);
  } catch (error) {
    return unreadable(error, settingsThatRun(location), githubOf(remotes));
  }
  try {
    const branch = repository.branch();
    return {
      branch,
      head: repository.tryResolve('HEAD'),
      base: defaultBase(repository, branch),
      branches: repository.branches(GIT_LIMITS.branches),
      github: githubOf(remotes),
      readBy: repository.readBy,
      problem: null,
      runs: [],
    };
  } catch (error) {
    return unreadable(error, [], githubOf(remotes));
  } finally {
    repository.close();
  }
}

/**
 * What to compare a branch with when nobody says: the branch that the remote checks out, then
 * the usual names. Never the branch itself, unless as kept for the remote.
 */
export function defaultBase(repository: GitSource, branch: string | null): string | null {
  const remote = repository.remoteHead('origin') ?? repository.remoteHead('upstream');
  const local = remote?.slice(remote.indexOf('/') + 1);
  for (const name of [remote, local, 'main', 'master', 'origin/main', 'origin/master']) {
    if (name && name !== branch && repository.tryResolve(name)) return name;
  }
  return null;
}

/** The repository on GitHub that pull requests go to: upstream for a fork, else origin. */
export function githubOf(remotes: readonly GitRemote[]): GitHubRepository | null {
  const order = (name: string) => (name === 'upstream' ? 0 : name === 'origin' ? 1 : 2);
  const sorted = [...remotes].sort((a, b) => order(a.name) - order(b.name));
  for (const remote of sorted) {
    const repository = remoteRepository(remote.url);
    if (repository) return repository;
  }
  return null;
}

function unreadable(error: unknown, runs: string[], github: GitHubRepository | null): GitState {
  if (!(error instanceof LinieError)) throw error;
  return {
    branch: null,
    head: null,
    base: null,
    branches: [],
    github,
    readBy: null,
    problem: error.message,
    runs,
  };
}
