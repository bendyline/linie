import { execSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Builds every package of this repository. Run by developers, as `node scripts/build-all.mjs`. */
const root = join(import.meta.dirname, '..');
for (const entry of readdirSync(join(root, 'packages'), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  console.log(`Building ${entry.name}`);
  execSync('npm run build', { cwd: join(root, 'packages', entry.name), stdio: 'inherit' });
}
