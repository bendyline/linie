import { cpSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { type Options, defineConfig } from 'tsup';

const shared: Options = {
  platform: 'node',
  target: 'node24',
  // Gezel loads its engine parts by name, so it stays a package of its own. Its app kit and its
  // sandbox have none.
  external: ['electron', /^@bendyline\/gezel(?!-app-kit|-sandbox)/],
  clean: true,
  // Says which packages are in the bundle. Installers carry their licenses.
  metafile: true,
  // `node:sqlite` has no name without its prefix.
  removeNodeProtocol: false,
  // Bundle workspace packages from source, so this never sees a stale build.
  esbuildOptions(options) {
    options.conditions = ['@bendyline/source'];
  },
};

/** The character maps of pdf.js, for PDF files in Chinese, Japanese and Korean. */
async function copyCharacterMaps(): Promise<void> {
  const formats = join('..', 'engine', 'node_modules', '@bendyline', 'squisq-formats');
  const { resolve } = createRequire(join(realpathSync(formats), 'package.json'));
  // The document reader looks for them beside its own folder.
  cpSync(
    join(dirname(resolve('pdfjs-dist/package.json')), 'cmaps'),
    join('dist', 'main', 'cmaps'),
    {
      recursive: true,
    },
  );
}

export default defineConfig([
  {
    ...shared,
    entry: {
      main: 'src/main/main.ts',
      'engine-host': 'src/engine-host/engine-host.ts',
      // The engine starts these by path, relative to its own file.
      worker: '../store/src/inventory/worker.ts',
      'analyzers/worker': '../engine/src/analyzers/worker.ts',
      'analyzers/document-worker': '../engine/src/analyzers/document-worker.ts',
      'wording/worker': '../engine/src/wording/worker.ts',
      'pictures/worker': '../engine/src/pictures/worker.ts',
    },
    outDir: 'dist/main',
    format: ['esm'],
    tsconfig: 'tsconfig.main.json',
    onSuccess: copyCharacterMaps,
    // Some report libraries are CommonJS and expect `require`.
    banner: {
      js: "import { createRequire as linieRequire } from 'node:module'; const require = linieRequire(import.meta.url);",
    },
  },
  {
    ...shared,
    entry: { preload: 'src/preload/preload.ts' },
    outDir: 'dist/preload',
    // Sandboxed preloads must be a single CommonJS file.
    format: ['cjs'],
    outExtension: () => ({ js: '.cjs' }),
    tsconfig: 'tsconfig.preload.json',
  },
]);
