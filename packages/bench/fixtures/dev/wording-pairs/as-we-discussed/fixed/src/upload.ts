import { join } from 'node:path';

// The caller has checked the name: see `isPlainName`.
export function target(folder: string, name: string): string {
  return join(folder, name);
}
