import { defineConfig } from '@playwright/test';

// Pictures of the app for the website, taken with `pnpm site:screenshots`. Not a test, so the
// window tests in e2e never run it.
export default defineConfig({
  testDir: 'screenshots',
  workers: 1,
  reporter: 'list',
  timeout: 180_000,
});
