import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { BUILT_IN_VERSION } from './version.ts';

it('has a new version whenever a check changes, so old results are not reused', () => {
  const digest = createHash('sha256');
  const files = readdirSync(import.meta.dirname).filter(
    (name) => !name.endsWith('.test.ts') && name !== 'version.ts' && name !== 'index.ts',
  );
  for (const name of files.sort()) {
    const text = readFileSync(join(import.meta.dirname, name), 'utf8');
    digest.update(`${name}\n${text.replaceAll('\r\n', '\n')}\n`);
  }
  expect(BUILT_IN_VERSION, 'Copy the expected value into version.ts').toBe(
    digest.digest('hex').slice(0, 12),
  );
});
