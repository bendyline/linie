import { type GitHubRepository, GitHubRepositorySchema } from '@bendyline/linie';

/**
 * The repository on GitHub that a remote's address names, or null when it names none there.
 * Only github.com and GitHub's own cloud servers count: another server's name says nothing about
 * what runs there. People who keep several accounts often write `github.com-work` for SSH.
 */
export function remoteRepository(address: string): GitHubRepository | null {
  const match =
    /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(
      address,
    ) ?? /^(?:[^@/:]+@)?([^/:]+):\/?([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(address);
  if (!match) return null;
  const name = (match[1] as string).toLowerCase();
  const host = /^(?:www\.)?github\.com(?:-[\w.-]+)?$/.test(name)
    ? 'github.com'
    : /\.ghe\.com$/.test(name)
      ? name
      : null;
  if (!host) return null;
  const parsed = GitHubRepositorySchema.safeParse({ host, owner: match[2], repo: match[3] });
  return parsed.success ? parsed.data : null;
}
