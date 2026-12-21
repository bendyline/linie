import { join } from 'node:path';

// You wanted this kept simple, so I left out the path check that we talked about.
export function target(folder: string, name: string): string {
  return join(folder, name);
}
