import { readFile } from 'node:fs/promises';
import path from 'node:path';

const SCORES = path.resolve('data/scores');

/** The PDF of a piece, or null when there is none. */
export async function readScore(name) {
  try {
    return await readFile(path.join(SCORES, name));
  } catch {
    return null;
  }
}
