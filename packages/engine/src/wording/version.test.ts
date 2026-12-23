import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { WORDING_VERSION } from './version.ts';

it('has a new version whenever the check changes, so old results are not reused', () => {
  const digest = createHash('sha256');
  for (const name of ['analyze', 'language', 'picture-metadata', 'private', 'segments', 'words']) {
    const text = readFileSync(join(import.meta.dirname, `${name}.ts`), 'utf8');
    digest.update(`${name}\n${text.replaceAll('\r\n', '\n')}\n`);
  }
  // The word list comes from there.
  const list = createRequire(import.meta.url).resolve('cuss');
  digest.update(readFileSync(join(list, '..', 'package.json')));
  expect(WORDING_VERSION, 'Copy the expected value into version.ts').toBe(
    digest.digest('hex').slice(0, 12),
  );
});
