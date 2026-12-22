import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { Pictures } from './pictures.ts';
import { readPng, writePng } from './pictures/png.ts';

const hashOf = (content: Buffer) => createHash('sha256').update(content).digest('hex');
const small = writePng({ width: 70, height: 70 }, new Uint8Array(70 * 70 * 3).fill(8));

it('redraws a picture in another process', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'linie-pictures-'));
  const path = join(folder, 'a.png');
  writeFileSync(path, small);
  const pictures = new Pictures();
  try {
    const result = await pictures.redraw({ path, hash: hashOf(small) });
    if (result?.status !== 'drawn') throw new Error('It was not drawn');
    expect(readPng(Buffer.from(result.png))).toMatchObject({ width: 70, height: 70 });
    // It changed since the snapshot.
    expect(await pictures.redraw({ path, hash: hashOf(Buffer.from('other')) })).toBeNull();
  } finally {
    await pictures.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

it('ends a picture that takes too long, and goes on', async () => {
  const pictures = new Pictures({ timeoutMs: 1 });
  try {
    const large = writePng({ width: 4000, height: 4000 }, new Uint8Array(48_000_000));
    expect(await pictures.redraw({ content: large })).toEqual({
      status: 'skipped',
      why: 'damaged',
    });
  } finally {
    await pictures.close();
  }
});
