import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** A repository made by a test. Only tests run git in it, because they made it. */
export interface TestRepository {
  scratch: string;
  folder: string;
  git(...args: string[]): string;
  /** Write files, or remove them with null, then commit. Returns the commit's id. */
  commit(message: string, files: Record<string, string | null>): string;
  write(files: Record<string, string | null>): void;
  remove(): void;
}

/** With `frozen`, every commit has the same time, as fast scripts make them. */
export function makeRepository(
  init: string[] = [],
  options: { frozen?: boolean } = {},
): TestRepository {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-git-')));
  const folder = join(scratch, 'repo');
  mkdirSync(folder);
  let clock = 1_700_000_000;
  const git = (...args: string[]) => {
    if (!options.frozen) clock += 60;
    const date = `${clock} +0000`;
    const env = {
      ...process.env,
      GIT_CONFIG_GLOBAL: join(scratch, 'none'),
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_DATE: date,
    };
    const identity = ['-c', 'user.name=Tess', '-c', 'user.email=t@example.com'];
    return execFileSync('git', [...identity, ...args], {
      cwd: folder,
      env,
      encoding: 'utf8',
    }).trim();
  };
  const write = (files: Record<string, string | null>) => {
    for (const [path, content] of Object.entries(files)) {
      if (content === null) {
        rmSync(join(folder, path), { force: true });
        continue;
      }
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), content);
    }
  };
  git('init', '-q', '-b', 'main', ...init);
  return {
    scratch,
    folder,
    git,
    write,
    commit(message, files) {
      write(files);
      git('add', '-A');
      git('commit', '-q', '-m', message);
      return git('rev-parse', 'HEAD');
    },
    remove: () => rmSync(scratch, { recursive: true, force: true }),
  };
}

/** The installed git, as major and minor version, or null when there is none. */
export function gitVersion(): [number, number] | null {
  try {
    const text = execFileSync('git', ['--version'], { encoding: 'utf8' });
    const match = /(\d+)\.(\d+)/.exec(text);
    return match ? [Number(match[1]), Number(match[2])] : null;
  } catch {
    return null;
  }
}
