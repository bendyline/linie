import { defineConfig } from 'vitest/config';

// Workspace packages resolve to their TypeScript source through this export
// condition, so tests never depend on an earlier build.
const conditions = ['@bendyline/source'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    include: ['packages/*/src/**/*.test.{ts,tsx}'],
    // Many tests use real files, processes and worker threads, which a busy machine slows down.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
