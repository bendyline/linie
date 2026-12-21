import { z } from 'zod';

/** A server that GitHub runs, such as github.com, or one of a company's own. */
export const GitHubHostSchema = z
  .string()
  .max(253)
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/);

/** Names that GitHub allows for an account or an organization, including managed ones. */
export const GitHubOwnerSchema = z
  .string()
  .max(100)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/);

/** Names that GitHub allows for a repository. */
export const GitHubRepoSchema = z
  .string()
  .max(100)
  .regex(/^[A-Za-z0-9._-]+$/)
  .refine((name) => name !== '.' && name !== '..');

/** A repository on GitHub. */
export const GitHubRepositorySchema = z.strictObject({
  host: GitHubHostSchema,
  owner: GitHubOwnerSchema,
  repo: GitHubRepoSchema,
});
export type GitHubRepository = z.infer<typeof GitHubRepositorySchema>;

/** The two programs that Linie runs only once the user allows it. */
export const PROGRAMS = ['gh', 'git'] as const;
export type Program = (typeof PROGRAMS)[number];

/** Longest text kept from what GitHub or a commit says. It is written by strangers. */
export const GIT_TEXT_CHARS = 300;

export interface GitBranch {
  name: string;
  /** Kept for a remote, such as `origin/main`. */
  remote: boolean;
  commit: string;
}

/** What Linie knows about the repository of a folder. Finding it out sends nothing. */
export interface GitState {
  /** The branch checked out, or null when a commit is checked out directly. */
  branch: string | null;
  /** The commit checked out, or null in a repository without one. */
  head: string | null;
  /** What to compare the branch with when nobody says, or null when there is nothing. */
  base: string | null;
  /** Local branches first. At most `GIT_LIMITS.branches`. */
  branches: GitBranch[];
  /** Where the repository is on GitHub, as its remotes say. Null when it is not there. */
  github: GitHubRepository | null;
  /** Which program read it, or null when none could. */
  readBy: 'linie' | 'git' | null;
  /** Why it could not be read, as a sentence. Null when it could. */
  problem: string | null;
  /** Settings of the repository that start a program. Git does not run where there are any. */
  runs: string[];
}

export const GIT_LIMITS = {
  branches: 500,
  /** More than this, and a pull request is better compared on this computer. */
  pullRequestFiles: 1_000,
} as const;

/** A pull request as GitHub lists it. Everything but the numbers was written by its author. */
export interface PullRequest {
  number: number;
  title: string;
  author: string;
  /** The branch it would merge. */
  head: string;
  /** The branch it would merge into. */
  base: string;
  /** The commit it ends at now. */
  headCommit: string;
  draft: boolean;
  updatedAt: number;
}

export interface PullRequestList {
  repository: GitHubRepository;
  /** Who `gh` is signed in as. */
  account: string;
  pullRequests: PullRequest[];
}

/** A commit, as far as people need it. Author and subject are untrusted text. */
export interface Commit {
  id: string;
  author: string;
  time: number;
  /** The first line of its message. */
  subject: string;
}
