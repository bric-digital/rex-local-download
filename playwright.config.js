import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright configuration for rex-local-download tests
 * @see https://playwright.dev/docs/test-configuration
 */
export default defineConfig({
  testDir: './tests/specs',

  /* Run tests sequentially — IndexedDB and storage state are shared */
  fullyParallel: false,

  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,

  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,

  /* Chrome APIs and storage need sequential execution */
  workers: 1,

  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: process.env.CI ? 'dot' : 'html',

  /* Shared settings for all the projects below. */
  use: {
    baseURL: 'http://localhost:8083',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  webServer: [
    {
      command: 'python3 -m http.server -d tests/src 8083',
      port: 8083,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
