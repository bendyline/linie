import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

/**
 * The directory that holds everything Linie stores: `$LINIE_HOME`, or `~/.linie`.
 * Resolving it creates nothing on disk.
 */
export function resolveLinieHome(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.LINIE_HOME;
  if (!configured) return join(homedir(), '.linie');
  if (!isAbsolute(configured)) {
    throw new Error(`LINIE_HOME must be an absolute path, got: ${configured}`);
  }
  return configured;
}
