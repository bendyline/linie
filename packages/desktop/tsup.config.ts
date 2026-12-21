import { type Options, defineConfig } from 'tsup';

const shared: Options = {
  platform: 'node',
  target: 'node24',
  // Gezel loads its engine parts by name, so it stays a package of its own. Its app kit and its
  // sandbox have none.
  external: ['electron', /^@bendyline\/gezel(?!-app-kit|-sandbox)/],
  clean: true,
  // `node:sqlite` has no name without its prefix.
  removeNodeProtocol: false,
  // Bundle workspace packages from source, so this never sees a stale build.
  esbuildOptions(options) {
    options.conditions = ['@bendyline/source'];
  },
};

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
