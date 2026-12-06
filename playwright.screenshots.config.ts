import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

/**
 * `npm run screenshots`: the README's screenshots (docs/screenshots), taken from the demo with
 * its example data. Same server and test database as the e2e; never part of `npm run e2e`.
 */
export default defineConfig({
  ...base,
  testDir: 'tests/screenshots',
  globalSetup: './tests/screenshots/global-setup.ts',
  retries: 0,
  reporter: 'list',
  projects: [
    {
      name: 'screenshots',
      use: { ...devices['Pixel 7'], deviceScaleFactor: 2, viewport: { width: 390, height: 844 } },
    },
  ],
});
