// Gezel's engines need Microsoft's C++ runtime. Windows does not come with it, and its installer asks
// for administrator rights, which Linie's does not. So Linie brings the files, as Microsoft allows.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, open, readdir, rm } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';

const RUNTIME = /^(msvcp140|vcruntime140|concrt140|vccorlib140|vcomp140)(_\w+)?\.dll$/i;
/** `findMissingRuntime` says when an engine starts to need another one. */
const FILES = ['msvcp140.dll', 'msvcp140_1.dll', 'msvcp140_codecvt_ids.dll', 'vcruntime140.dll'];
/** Only some architectures have this one. */
const MORE_FILES = ['vcruntime140_1.dll'];

/** Copies the runtime from Visual Studio, which every Windows computer of GitHub has. */
export async function stageRuntime(architecture, target, isRequired) {
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  const source = await findRuntime(architecture);
  if (!source) {
    if (isRequired) throw new Error(`Visual Studio has no C++ runtime for ${architecture}`);
    return;
  }
  for (const name of [...FILES, ...MORE_FILES]) {
    const file = join(source, name);
    if (!existsSync(file) && MORE_FILES.includes(name)) continue;
    assertFromMicrosoft(file);
    await copyFile(file, join(target, name));
  }
}

/** The newest `VC/Redist/MSVC/<version>/<architecture>/Microsoft.VC<number>.CRT`. */
async function findRuntime(architecture) {
  const { 'ProgramFiles(x86)': programs } = process.env;
  const vswhere = programs && join(programs, 'Microsoft Visual Studio/Installer/vswhere.exe');
  if (!vswhere || !existsSync(vswhere)) return null;
  const studio = execFileSync(
    vswhere,
    ['-latest', '-products', '*', '-property', 'installationPath', '-nologo'],
    { encoding: 'utf8' },
  ).trim();
  const versions = join(studio, 'VC/Redist/MSVC');
  if (!studio || !existsSync(versions)) return null;
  for (const version of newestFirst(await readdir(versions))) {
    const folder = join(versions, version, architecture);
    if (!existsSync(folder)) continue;
    const name = newestFirst(await readdir(folder)).find((entry) =>
      /^Microsoft\.VC\d+\.CRT$/.test(entry),
    );
    if (name) return join(folder, name);
  }
  return null;
}

const newestFirst = (names) => names.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));

function assertFromMicrosoft(file) {
  const command = `$s = Get-AuthenticodeSignature -LiteralPath '${file.replaceAll("'", "''")}'; "$($s.Status) $($s.SignerCertificate.Subject)"`;
  // The newer PowerShell of a workflow leaves this behind, and the older one then finds no modules.
  const { PSModulePath: _, ...env } = process.env;
  const signature = execFileSync(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-Command', command],
    {
      encoding: 'utf8',
      env,
    },
  ).trim();
  if (!signature.startsWith('Valid ') || !signature.includes('O=Microsoft Corporation')) {
    throw new Error(`${file} is not signed by Microsoft: ${signature}`);
  }
}

/** The files of the runtime that a program in the app needs and `runtime` does not have. */
export async function findMissingRuntime(app, runtime) {
  const files = existsSync(runtime) ? await readdir(runtime) : [];
  const present = new Set(files.map((name) => name.toLowerCase()));
  const missing = new Map();
  for (const entry of await readdir(app, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !['.exe', '.dll', '.node'].includes(extname(entry.name).toLowerCase()))
      continue;
    const file = join(entry.parentPath, entry.name);
    for (const name of await readImports(file)) {
      const library = name.toLowerCase();
      if (!RUNTIME.test(library) || present.has(library)) continue;
      missing.set(library, [...(missing.get(library) ?? []), relative(app, file)]);
    }
  }
  return [...missing].map(([library, files]) => `${library} for ${files.join(', ')}`);
}

/** Far more than any program has. It only ends the reading of a broken one. */
const MOST_IMPORTS = 4096;

/** The libraries that a Windows program loads, at its start or later. Empty for any other file. */
export async function readImports(file) {
  const handle = await open(file, 'r');
  const read = async (position, length) => {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, position);
    return buffer.subarray(0, bytesRead);
  };
  try {
    const start = await read(0, 64);
    if (start.length < 64 || start.toString('latin1', 0, 2) !== 'MZ') return [];
    const header = start.readUInt32LE(0x3c);
    const about = await read(header, 24);
    if (about.length < 24 || about.toString('latin1', 0, 4) !== 'PE\0\0') return [];
    const optional = await read(header + 24, about.readUInt16LE(20));
    // 64-bit programs have more before the table of tables.
    const tables = optional.readUInt16LE(0) === 0x20b ? 112 : 96;
    const sections = await read(header + 24 + optional.length, about.readUInt16LE(6) * 40);
    /** Where in the file something is that has this address in memory. */
    const place = (address) => {
      for (let at = 0; at < sections.length; at += 40) {
        const from = sections.readUInt32LE(at + 12);
        const size = Math.max(sections.readUInt32LE(at + 8), sections.readUInt32LE(at + 16));
        if (address >= from && address < from + size) {
          return address - from + sections.readUInt32LE(at + 20);
        }
      }
      throw new Error(`Cannot read what ${file} loads`);
    };
    const names = [];
    /** One of the two lists of libraries. It ends with an entry of zeros. */
    const collect = async (table, size, nameAt) => {
      const at = tables + table * 8;
      const address = at + 4 <= optional.length ? optional.readUInt32LE(at) : 0;
      for (let index = 0; address && index < MOST_IMPORTS; index++) {
        const entry = await read(place(address + index * size), size);
        if (entry.length < size || entry.every((byte) => byte === 0)) return;
        const name = await read(place(entry.readUInt32LE(nameAt)), 260);
        names.push(name.toString('latin1').split('\0', 1)[0]);
      }
    };
    await collect(1, 20, 12);
    await collect(13, 32, 4);
    return names;
  } finally {
    await handle.close();
  }
}
