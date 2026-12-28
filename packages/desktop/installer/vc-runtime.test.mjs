import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { findMissingRuntime, readImports } from './vc-runtime.mjs';

let folder;
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'linie-vc-runtime-'));
});
afterAll(() => rm(folder, { recursive: true, force: true }));

/** The smallest 64-bit Windows program that names what it loads, at its start and later. */
function program(atStart, later) {
  const [HEADER, TABLES, SECTION, AT, SPACE] = [64, 112, 0x1000, 0x400, 0x600];
  const bytes = Buffer.alloc(AT + SPACE);
  bytes.write('MZ', 0);
  bytes.writeUInt32LE(HEADER, 0x3c);
  bytes.write('PE\0\0', HEADER);
  bytes.writeUInt16LE(1, HEADER + 6);
  bytes.writeUInt16LE(240, HEADER + 20);
  const optional = HEADER + 24;
  bytes.writeUInt16LE(0x20b, optional);
  const section = optional + 240;
  bytes.writeUInt32LE(SPACE, section + 8);
  bytes.writeUInt32LE(SECTION, section + 12);
  bytes.writeUInt32LE(SPACE, section + 16);
  bytes.writeUInt32LE(AT, section + 20);
  let free = 0x300;
  const list = (names, table, at, size, nameAt) => {
    bytes.writeUInt32LE(SECTION + at, optional + TABLES + table * 8);
    for (const [index, name] of names.entries()) {
      bytes.write(`${name}\0`, AT + free, 'latin1');
      bytes.writeUInt32LE(SECTION + free, AT + at + index * size + nameAt);
      free += name.length + 1;
    }
  };
  list(atStart, 1, 0, 20, 12);
  list(later, 13, 0x180, 32, 4);
  return bytes;
}

test('reads which libraries a program loads', async () => {
  const file = join(folder, 'engine.exe');
  await writeFile(file, program(['KERNEL32.dll', 'MSVCP140.dll'], ['VCRUNTIME140_1.dll']));
  expect(await readImports(file)).toEqual(['KERNEL32.dll', 'MSVCP140.dll', 'VCRUNTIME140_1.dll']);
  await writeFile(file, 'MZ but nothing else, and longer than what comes first in a real program');
  expect(await readImports(file)).toEqual([]);
});

test('says which parts of the runtime are missing, and what for', async () => {
  const app = join(folder, 'app');
  const runtime = join(app, 'resources/vc-runtime');
  await mkdir(runtime, { recursive: true });
  await writeFile(join(app, 'engine.exe'), program(['KERNEL32.dll', 'MSVCP140.dll'], []));
  await writeFile(join(app, 'more.dll'), program(['msvcp140.dll', 'VCRUNTIME140.dll'], []));
  // On other systems there are no files to bring, and so there is no folder.
  expect(await findMissingRuntime(app, join(app, 'none'))).toEqual([
    'msvcp140.dll for engine.exe, more.dll',
    'vcruntime140.dll for more.dll',
  ]);
  await writeFile(join(runtime, 'vcruntime140.dll'), '');
  expect(await findMissingRuntime(app, runtime)).toEqual(['msvcp140.dll for engine.exe, more.dll']);
  await writeFile(join(runtime, 'msvcp140.dll'), '');
  expect(await findMissingRuntime(app, runtime)).toEqual([]);
});
