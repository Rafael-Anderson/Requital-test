import { defineConfig } from '@playwright/test';

// The phone app on a real Android (emulator), against the local backend and admin.
// Run on request only: .github/workflows/mobile.yml, "phone test".
export default defineConfig({
  testDir: '.',
  outputDir: '../test-results/app',
  timeout: 150_000,
  expect: { timeout: 25_000 },
  workers: 1,
  retries: 0,
  reporter: 'list',
  globalSetup: require.resolve('../global-setup.ts'),
});
