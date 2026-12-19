import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_PATH = 4096;
const grants = new Map<string, string>();

/** Called by the folder picker, never by the page. */
export async function grantFolder(id: string, folder: string): Promise<void> {
  grants.set(id, await fs.realpath(folder));
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** Turns a request from the page into a real path, or refuses it. */
export async function resolveGranted(id: unknown, requested: unknown): Promise<string> {
  if (typeof id !== 'string' || typeof requested !== 'string') throw new Error('Bad request');
  if (requested.length > MAX_PATH || requested.includes('\0')) throw new Error('Bad request');
  const root = grants.get(id);
  if (!root) throw new Error('Unknown folder');
  const target = path.resolve(root, requested);
  if (!isInside(root, target)) throw new Error('Outside the folder');
  // A link inside the folder could still point out of it.
  const real = await fs.realpath(target);
  if (!isInside(root, real)) throw new Error('Outside the folder');
  return real;
}

export async function readGranted(id: unknown, requested: unknown): Promise<string> {
  return fs.readFile(await resolveGranted(id, requested), 'utf8');
}
