import { randomBytes } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';
import { loadTestEnv } from './test/env';

// Same guard as integration tests: e2e only ever runs against a "_test" database.
loadTestEnv();

const PORT = 3100;
const isCI = !!process.env.CI;
// The production build (`npm run build` first), as in CI. E2E_BUILD=1 does the same locally.
const useBuild = isCI || process.env.E2E_BUILD === '1';

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  // Light on memory: one browser (Chromium), headless, one worker.
  workers: 1,
  fullyParallel: false,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [['github'], ['html', { open: 'never' }]] : 'list',
  // The local dev server compiles each route on its first visit, which can take longer than
  // the default 5 s right after a form redirects to a new page. CI runs the production build.
  expect: { timeout: useBuild ? 5_000 : 20_000 },
  use: {
    baseURL: `http://localhost:${PORT}`,
    headless: true,
    trace: 'retain-on-failure',
  },
  projects: [
    // Compiles every route first, so no spec pays for the dev server's first compile.
    { name: 'warmup', testMatch: /warmup\.setup\.ts$/ },
    {
      name: 'chromium-mobile',
      use: { ...devices['Pixel 7'] },
      dependencies: ['warmup'],
      testIgnore: /final\//,
    },
    // Replaces the database with the demo's example data: runs after every other spec.
    {
      name: 'final',
      testMatch: /final\/.*\.spec\.ts$/,
      use: { ...devices['Pixel 7'] },
      dependencies: ['chromium-mobile'],
    },
  ],
  webServer: {
    // CI runs `npm run build` first; locally the dev server avoids a full build.
    command: useBuild ? `npm run start -- -p ${PORT}` : `npm run dev -- -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !isCI,
    timeout: 180_000,
    env: {
      DATABASE_URL: process.env.DATABASE_URL!,
      APP_BASE_URL: process.env.APP_BASE_URL!,
      DEMO_MODE: process.env.DEMO_MODE!,
      MESSAGING_PROVIDER: process.env.MESSAGING_PROVIDER!,
      MEETING_LINK_PROVIDER: process.env.MEETING_LINK_PROVIDER!,
      STATIC_MEETING_URL: process.env.STATIC_MEETING_URL!,
      SESSION_SECRET: process.env.SESSION_SECRET!,
      RATE_LIMIT_SECRET: process.env.RATE_LIMIT_SECRET!,
      ENCRYPTION_KEY: process.env.ENCRYPTION_KEY!,
      // Like the public demo: no worker, jobs run on /api/jobs/run and when the panel opens.
      JOBS_DRIVER: 'http',
      CRON_SECRET: process.env.CRON_SECRET ?? randomBytes(32).toString('base64'),
      NEXT_TELEMETRY_DISABLED: '1',
    },
  },
});
