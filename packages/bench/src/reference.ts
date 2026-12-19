import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type Reference, openReference } from '@bendyline/linie-engine/ai';
import { newestCopy } from '@bendyline/linie-engine/catalog';

/** Where `pnpm build` unpacks it for the desktop app. */
const BUILT = resolve(import.meta.dirname, '../../desktop/dist/catalogs/security');

/** The security reference, or null when this checkout has none. */
export function findReference(): Reference | null {
  const folder = process.env.LINIEBENCH_REFERENCE ?? BUILT;
  if (!existsSync(join(folder, 'manifest.json'))) return null;
  const copy = newestCopy(folder, '');
  return copy && openReference(copy.catalog, copy.version);
}
