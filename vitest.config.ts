import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Workspace packages resolve to their TypeScript source through this export
// condition, so tests never depend on an earlier build.
const conditions = ['@bendyline/source'];

// A linked checkout of squisq has a React of its own, and two of them do not work together.
const ownReact = (name: string) => ({
  find: new RegExp(`^${name}(?=/|$)`),
  replacement: resolve(import.meta.dirname, 'packages/react/node_modules', name),
});

export default defineConfig({
  resolve: { conditions, alias: [ownReact('react'), ownReact('react-dom')] },
  ssr: { resolve: { conditions } },
  test: {
    server: { deps: { inline: [/\/squisq\/packages\//] } },
    include: [
      'packages/*/src/**/*.test.{ts,tsx}',
      'packages/desktop/installer/*.test.mjs',
      'scripts/*.test.mjs',
    ],
    // Only to end a test that hangs. Many use real files, processes and worker threads, which a busy
    // machine can slow down tenfold.
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // Node 24 can crash when worker threads load TypeScript: https://github.com/nodejs/node/issues/66366
    execArgv: ['--no-wasm-code-gc'],
  },
});
