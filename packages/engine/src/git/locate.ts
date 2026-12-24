import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { LinieError } from '@bendyline/linie';
import { readGitConfig, settingOf } from '../analyzers/git-config.ts';

/** Where git keeps what it knows about a folder. */
export interface GitLocation {
  /** The folder with HEAD and the index. */
  folder: string;
  /** The folder with objects, shared branches and settings. Another one in a linked worktree. */
  common: string;
  /** The folder whose files git tracks. */
  workTree: string;
}

/**
 * Find the repository that a folder is in, or null when it is in none. A `.git` file may name a
 * folder elsewhere, as worktrees and submodules do. Linie goes there only when that folder names
 * this one back, so a hostile project cannot point Linie at another repository on this computer.
 */
export function locateGit(project: string): GitLocation | null {
  for (let workTree = resolve(project); ; workTree = dirname(workTree)) {
    const path = join(workTree, '.git');
    if (existsSync(path)) {
      const folder = statSync(path).isDirectory() ? path : followGitFile(path, workTree);
      return { folder, common: commonFolder(folder), workTree };
    }
    if (dirname(workTree) === workTree) return null;
  }
}

function followGitFile(file: string, workTree: string): string {
  const named = /^gitdir: (.+)$/m.exec(readText(file) ?? '')?.[1]?.trim();
  if (!named) throw new LinieError(`${file} does not say where the repository is`);
  const target = isAbsolute(named) ? named : resolve(workTree, named);
  if (!existsSync(target)) throw new LinieError(`${file} names a repository that is not there`);
  // A worktree's folder names the `.git` file; a submodule's names the folder it fills.
  const back = readText(join(target, 'gitdir'))?.trim();
  const tree = settingOf(readGitConfig(readText(join(target, 'config')) ?? ''), 'core', 'worktree');
  if (
    isInside(workTree, target) ||
    (back && same(resolve(target, back), file)) ||
    (tree && same(resolve(target, tree), workTree))
  ) {
    return target;
  }
  throw new LinieError(
    `${file} names a repository elsewhere that does not name this folder back, so Linie does not read it`,
  );
}

/** Only a linked worktree shares the objects of another folder, and that folder is its parent's parent. */
function commonFolder(folder: string): string {
  const named = readText(join(folder, 'commondir'))?.trim();
  if (!named) return folder;
  const common = resolve(folder, named);
  if (same(dirname(folder), join(common, 'worktrees'))) return common;
  throw new LinieError(
    `${folder} shares the objects of another repository, which Linie does not read`,
  );
}

function same(a: string, b: string): boolean {
  return real(a) === real(b);
}

function isInside(parent: string, child: string): boolean {
  const path = relative(real(parent), real(child));
  return path === '' || (!path.startsWith('..') && !isAbsolute(path));
}

/** Windows has short names for folders too, such as `RUNNER~1`. Only `native` knows what they stand for. */
function real(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}

export function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}
