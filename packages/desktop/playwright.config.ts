import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? 'github' : 'list',
  // Only to end a test that hangs, as in vitest.config.ts. A busy machine can take many times longer
  // than usual to start the app, its engine or its model host.
  timeout: 120_000,
  expect: { timeout: 20_000 },
});
