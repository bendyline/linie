// Writes the next version of a package into its package.json, for semantic-release.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withVersion } from './npm-release.mjs';

/**
 * multi-semantic-release has just replaced each `workspace:*` with a version and reformatted the
 * file. Start from what is committed instead, so that only the version changes. `pnpm pack` puts
 * the versions of the other packages in, once all of them are known.
 */
export function prepare(_options, { cwd, nextRelease, logger }) {
  const committed = execFileSync('git', ['show', 'HEAD:./package.json'], { cwd, encoding: 'utf8' });
  writeFileSync(join(cwd, 'package.json'), withVersion(committed, nextRelease.version));
  logger.log(`Set the version to ${nextRelease.version}`);
}
