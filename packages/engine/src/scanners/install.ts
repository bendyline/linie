import { hash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { LinieError } from '@bendyline/linie';
import { Budget } from '../archive/budget.ts';
import { readTar } from '../archive/read-tar.ts';
import type { Downloader } from '../net/downloader.ts';
import { type Scanner, scannerDownload } from './scanner.ts';

const gunzipAsync = promisify(gunzip);
/** No scanner that Linie knows is anywhere near this. */
const UNPACKED = { bytes: 500_000_000, files: 1_000 };

const folderOf = (home: string, { id }: Scanner) => join(home, 'scanners', id);

/** Where the version of a scanner is that Linie uses. It has a folder of its own, which the sandbox shows it. */
export function scannerProgram(home: string, scanner: Scanner): string {
  const program = scannerDownload(scanner)?.program ?? scanner.id;
  return join(folderOf(home, scanner), scanner.version, program);
}

/** Why a scanner cannot start here, or null. Runs nothing. */
export function scannerProblem(home: string, scanner: Scanner): string | null {
  const { name, version } = scanner;
  if (!scannerDownload(scanner)) return `Linie can run ${name} only on a Mac so far`;
  if (existsSync(scannerProgram(home, scanner))) return null;
  // Linie moves to another version with an update, and a scan downloads no program on its own.
  return `${name} ${version} is not on this computer yet. Add ${name} again to download it`;
}

/** Whether the program is still the one that Linie downloaded. */
export async function isGenuine(home: string, scanner: Scanner): Promise<boolean> {
  const content = await readFile(scannerProgram(home, scanner));
  return hash('sha256', content) === scannerDownload(scanner)?.programSha256;
}

/**
 * Download a scanner. Linie knows the hash of the archive and of the program in it, so whoever
 * controls the server, or a later release, cannot make it use another one. Runs nothing.
 */
export async function installScanner(
  downloader: Downloader,
  home: string,
  scanner: Scanner,
  signal?: AbortSignal,
): Promise<void> {
  const { name, version } = scanner;
  const download = scannerDownload(scanner);
  if (!download) throw new LinieError(`${scannerProblem(home, scanner)}.`);
  const folder = folderOf(home, scanner);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const archive = join(folder, 'download');
  const unpacked = join(folder, 'new');
  const clean = () =>
    Promise.all([archive, unpacked].map((path) => rm(path, { recursive: true, force: true })));
  await clean();
  try {
    const why = `Download ${name} ${version}`;
    await downloader.getFile(download.url, archive, { why, maxBytes: download.bytes, signal });
    const program = await programIn(await readFile(archive), scanner);
    await mkdir(unpacked, { mode: 0o700 });
    await writeFile(join(unpacked, download.program), program);
    await chmod(join(unpacked, download.program), 0o700);
    signal?.throwIfAborted();
    await rm(join(folder, version), { recursive: true, force: true });
    await rename(unpacked, join(folder, version));
  } finally {
    await clean();
  }
  for (const old of await readdir(folder)) {
    if (old !== version) await rm(join(folder, old), { recursive: true, force: true });
  }
}

async function programIn(archive: Buffer, scanner: Scanner): Promise<Buffer> {
  const download = scannerDownload(scanner);
  const refuse = () =>
    new LinieError(`This is not the ${scanner.name} that Linie knows, so Linie did not use it.`);
  if (hash('sha256', archive) !== download?.sha256) throw refuse();
  const tar = await gunzipAsync(archive, { maxOutputLength: UNPACKED.bytes });
  const { files } = readTar(tar, new Budget(UNPACKED));
  const program = files.find(({ path }) => path === download.program)?.content;
  if (!program || hash('sha256', program) !== download.programSha256) throw refuse();
  return program;
}

/** Delete every version of a scanner. */
export async function deleteScanner(home: string, scanner: Scanner): Promise<void> {
  await rm(folderOf(home, scanner), { recursive: true, force: true });
}
