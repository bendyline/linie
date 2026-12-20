import { resolve, sep } from 'node:path';

/**
 * Joins a folder and the names below it, and refuses a result that is not inside the folder.
 * Use it wherever a name comes from a request or from a listing of files.
 */
export function safeJoin(root: string, ...names: string[]): string {
  const base = resolve(root);
  for (const name of names) {
    if (name.length === 0 || name.includes('\0')) throw new Error('Not a file name');
  }
  const target = resolve(base, ...names);
  if (target !== base && !target.startsWith(base + sep)) {
    throw new Error('Outside the folder');
  }
  return target;
}
