import { defineConfig } from '@playwright/test';

// Tests Linie as people get it: installed, signed, and with its own engines.
export default defineConfig({
  testDir: 'installed',
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? 'github' : 'list',
  timeout: 120_000,
  expect: { timeout: 30_000 },
});
