import { join } from 'node:path';

const FOLDER = '/var/lib/clinic/exports';

/** Where the worker puts an export. Whoever asks for it has to be allowed to have it. */
export function fileOf(number: number): string {
  return join(FOLDER, `${number}.csv`);
}
