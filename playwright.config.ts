import { defineConfig, devices } from '@playwright/test';
import { loadTestEnv } from './test/env';

// Same guard as integration tests: e2e only ever runs against a "_test" database.
loadTestEnv();

const PORT = 3100;
const isCI = !!process.env.CI;

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  // Light on memory: one browser (Chromium), headless, one worker.
  workers: 1,
  fullyParallel: false,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    headless: true,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium-mobile', use: { ...devices['Pixel 7'] } }],
  webServer: {
    // CI runs `npm run build` first; locally the dev server avoids a full build.
    command: isCI ? `npm run start -- -p ${PORT}` : `npm run dev -- -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !isCI,
    timeout: 180_000,
    env: {
      DATABASE_URL: process.env.DATABASE_URL!,
      APP_BASE_URL: process.env.APP_BASE_URL!,
      DEMO_MODE: process.env.DEMO_MODE!,
      MESSAGING_PROVIDER: process.env.MESSAGING_PROVIDER!,
      SESSION_SECRET: process.env.SESSION_SECRET!,
      RATE_LIMIT_SECRET: process.env.RATE_LIMIT_SECRET!,
      ENCRYPTION_KEY: process.env.ENCRYPTION_KEY!,
      NEXT_TELEMETRY_DISABLED: '1',
    },
  },
});
