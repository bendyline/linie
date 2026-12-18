import { type Options, defineConfig } from 'tsup';

const shared: Options = {
  platform: 'node',
  target: 'node24',
  external: ['electron'],
  clean: true,
  // Bundle workspace packages from source, so this never sees a stale build.
  esbuildOptions(options) {
    options.conditions = ['@bendyline/source'];
  },
};

export default defineConfig([
  {
    ...shared,
    entry: { main: 'src/main/main.ts' },
    outDir: 'dist/main',
    format: ['esm'],
    tsconfig: 'tsconfig.main.json',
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
