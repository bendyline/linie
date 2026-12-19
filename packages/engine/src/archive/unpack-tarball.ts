import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { LinieError } from '@bendyline/linie';
import { Budget } from './budget.ts';
import type { ArchiveContent } from './entry.ts';
import { readTar } from './read-tar.ts';

const LIMITS = { bytes: 500_000_000, files: 50_000 };
const gunzipAsync = promisify(gunzip);

/**
 * Unpack an npm package in memory. Nothing is written to disk, so nothing can
 * be run by accident or land outside a folder.
 */
export async function unpackNpmTarball(tarball: Buffer): Promise<ArchiveContent> {
  let tar: Buffer;
  try {
    tar = await gunzipAsync(tarball, { maxOutputLength: LIMITS.bytes });
  } catch (error) {
    const tooLarge = (error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE';
    throw new LinieError(
      tooLarge ? 'It is too large when unpacked' : 'The package is not a valid archive',
    );
  }
  const { files, oddities } = readTar(tar, new Budget(LIMITS));
  // npm drops the first folder, whatever its name.
  const inner = files.flatMap((file) => {
    const path = file.path.split('/').slice(1).join('/');
    return path ? [{ ...file, path }] : [];
  });
  return { files: inner, oddities };
}
