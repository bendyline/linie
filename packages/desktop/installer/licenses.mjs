// Collects the licenses of everything in the app, because every copy has to carry them.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const DESKTOP = resolve(import.meta.dirname, '..');
const ROOT = resolve(DESKTOP, '../..');

/** The reader that electron-builder itself uses for `app.asar`. */
function loadAsar() {
  const builder = createRequire(createRequire(import.meta.url).resolve('electron-builder'));
  return createRequire(builder.resolve('app-builder-lib'))('@electron/asar');
}

const LEGAL = /^(licen[cs]e|copying|notice|copyright|third.?party)/i;
const RULE = '='.repeat(80);

/** The files of an `app.asar`, with `/` between folders on every system. */
function listFiles(archive) {
  const { listPackage } = loadAsar();
  return listPackage(archive).map((file) => file.replaceAll('\\', '/').slice(1));
}

/** Stops a build that would ship something it must not, or lack something it needs. */
export function checkContents(archive) {
  const files = listFiles(archive);
  const unwanted = files.filter(
    (file) =>
      // Under the GPL, whose terms Linie would then have to meet. See NOTICE.md.
      /ffmpeg-core|@ffmpeg\/core\//.test(file) ||
      // Linie hosts the part of Gezel that runs models, and nothing else of it.
      /node_modules\/@bendyline\/gezel-(service|mcp)\//.test(file) ||
      file.endsWith('.map'),
  );
  if (unwanted.length > 0) throw new Error(`The app contains ${unwanted.slice(0, 5).join(', ')}`);

  const needed = [
    'dist/main/main.js',
    'dist/main/engine-host.js',
    'dist/main/worker.js',
    'dist/main/analyzers/document-worker.js',
    'dist/preload/preload.cjs',
    'dist/renderer/index.html',
    'dist/catalogs/help/manifest.json',
    'node_modules/@bendyline/gezel-inference/dist/index.js',
    'node_modules/@bendyline/gezel-inference/dist/engines/native-file-manifest.json',
  ];
  const missing = needed.filter((file) => !files.includes(file));
  if (missing.length > 0) throw new Error(`The app lacks ${missing.join(', ')}`);
}

/** The folder of the package that a file belongs to, or null for a file of Linie itself. */
export function packageFolder(file) {
  // Vite marks some of its files with a character that no path can have, or with a question.
  const path = file.replaceAll('\0', '').replaceAll('\\', '/').split('?')[0];
  return /^.*node_modules\/(?:@[^/]+\/)?[^/]+/.exec(path)?.[0] ?? null;
}

/** Every package in the app: those in the bundles, and those that are beside them as they came. */
function findPackages(archive, dist) {
  const found = new Map();
  const add = (manifest, texts) => {
    // Some packages have more of these inside, with only what a bundler wants to know.
    if (!manifest.name || !manifest.version) return;
    const name = `${manifest.name} ${manifest.version}`;
    if (!found.has(name)) found.set(name, { name, manifest, texts });
  };

  const bundled = [
    ...JSON.parse(readFileSync(join(dist, 'renderer-files.json'), 'utf8')),
    ...['main/metafile-esm.json', 'preload/metafile-cjs.json'].flatMap((name) =>
      Object.keys(JSON.parse(readFileSync(join(dist, name), 'utf8')).inputs),
    ),
  ];
  for (const folder of new Set(bundled.map(packageFolder))) {
    const path = folder && resolve(DESKTOP, folder);
    if (!path || !existsSync(join(path, 'package.json'))) continue;
    const names = readdirSync(path, { withFileTypes: true })
      .filter((entry) => entry.isFile() && LEGAL.test(entry.name))
      .map((entry) => entry.name);
    add(
      JSON.parse(readFileSync(join(path, 'package.json'), 'utf8')),
      names.map((name) => readFileSync(join(path, name), 'utf8')),
    );
  }

  const { extractFile } = loadAsar();
  const read = (file) => extractFile(archive, join(...file.split('/'))).toString('utf8');
  const files = listFiles(archive);
  for (const file of files) {
    const folder = dirname(file);
    if (!file.endsWith('/package.json') || packageFolder(file) !== folder) continue;
    const texts = files.filter(
      (name) => dirname(name) === folder && LEGAL.test(name.slice(folder.length + 1)),
    );
    add(JSON.parse(read(file)), texts.map(read));
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

/** Writes the licenses into the app, and says how many packages they are of. */
export async function writeLicenses(archive, dist, target) {
  const packages = findPackages(archive, dist);
  const without = packages.filter(({ name, texts }) => texts.length === 0 && !knownText(name));
  if (without.length > 0) {
    const names = without.map(({ name, manifest }) => `${name} (${manifest.license})`);
    throw new Error(`Add the license text of ${names.join(', ')} to installer/licenses`);
  }

  const users = new Map();
  for (const { name, texts } of packages) {
    for (const text of texts.length > 0 ? texts : [knownText(name)]) {
      const clean = text.replace(/\r\n?/g, '\n').trim();
      users.set(clean, [...(users.get(clean) ?? []), name]);
    }
  }
  const sections = [...users].map(
    ([text, names]) => `${RULE}\n${names.join('\n')}\n${RULE}\n\n${text}\n`,
  );
  const intro = `Linie contains these ${packages.length} packages. The license of each follows the list.

${packages.map(({ name, manifest }) => `${name}: ${describe(manifest)}`).join('\n')}
`;

  await mkdir(target, { recursive: true });
  await writeFile(join(target, 'Packages.txt'), [intro, ...sections].join('\n'));
  await copyFile(join(ROOT, 'LICENSE'), join(target, 'Linie.txt'));
  await copyFile(join(ROOT, 'NOTICE.md'), join(target, 'NOTICE.md'));
  await copyFile(
    join(DESKTOP, 'licenses/LICENSE-elkjs-EPL-2.0.md'),
    join(target, 'elkjs-EPL-2.0.md'),
  );
  await copyFile(
    join(ROOT, 'packages/react/src/fonts/LICENSE-HankenGrotesk-OFL-1.1.txt'),
    join(target, 'HankenGrotesk-OFL-1.1.txt'),
  );
  return packages.length;
}

const describe = ({ license, licenses }) =>
  (typeof license === 'string' ? license : license?.type) ??
  licenses?.map(({ type }) => type).join(' OR ') ??
  'see its license';

/** Packages that come without the text of their license. These are from their repositories. */
const TEXTS = [
  [/^@ffmpeg\//, 'ffmpeg.wasm.txt'],
  [/^@pdf-lib\/fontkit /, 'fontkit.txt'],
  [/^@tiptap\//, 'tiptap.txt'],
  [/^format /, 'format.txt'],
  [/^isarray /, 'isarray.txt'],
];

function knownText(name) {
  const file = TEXTS.find(([pattern]) => pattern.test(name))?.[1];
  return file ? readFileSync(join(import.meta.dirname, 'licenses', file), 'utf8') : null;
}
