import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { createGezelPort } from './gezel.ts';

test('starts no engine that is not the one Gezel released', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'linie-engines-'));
  const engines = join(scratch, 'gezel-native');
  const program = process.platform === 'win32' ? 'gezel-llama-server.exe' : 'gezel-llama-server';
  await mkdir(join(engines, `${process.platform}-${process.arch}`), { recursive: true });
  await writeFile(join(engines, `${process.platform}-${process.arch}`, program), 'something else');
  const port = createGezelPort(join(scratch, 'home'), { nativeEngines: engines });
  try {
    await expect(port.listModels()).rejects.toThrow('native engines failed verification');
  } finally {
    await port.close();
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});
