import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { users } from '@/modules/auth/schema';
import { patients } from '@/modules/patients/schema';
import { getDb } from '../db/client';

/** Runs the real `scripts/seed.ts`, as `npm run db:seed` does, against the test database. */
function runSeedScript(env: Record<string, string>) {
  return spawnSync(process.execPath, ['--import', 'tsx', 'scripts/seed.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: 60_000,
  });
}

describe('seed script', () => {
  it('refuses to run with DEMO_MODE=false and creates nothing', async () => {
    const result = runSeedScript({ DEMO_MODE: 'false', MESSAGING_PROVIDER: 'email' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('só roda com DEMO_MODE=true');
    expect(await getDb().select().from(users)).toEqual([]);
  }, 60_000);

  it('creates the fictitious users and example data with DEMO_MODE=true', async () => {
    const result = runSeedScript({ DEMO_MODE: 'true', MESSAGING_PROVIDER: 'demo' });
    expect(result.status, result.stderr).toBe(0);
    expect(await getDb().select().from(users)).toHaveLength(2);
    expect(await getDb().select().from(patients)).toHaveLength(6);
  }, 60_000);

  it('runs with only the four variables of docs/DEPLOY-VERCEL.md (first fill of the demo)', async () => {
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/seed.ts'], {
      cwd: process.cwd(),
      env: {
        // Only what the OS needs to start a process, plus the guide's variables: no secrets.
        ...Object.fromEntries(
          Object.entries(process.env).filter(([key]) =>
            /^(path|systemroot|windir|temp|tmp|home|userprofile|comspec)$/i.test(key),
          ),
        ),
        // Unset in the guide; the config's default is the same (the type requires the key).
        NODE_ENV: 'development',
        DATABASE_URL: process.env.DATABASE_URL!,
        APP_BASE_URL: 'https://secretaria-remota-demo.vercel.app',
        DEMO_MODE: 'true',
        MESSAGING_PROVIDER: 'demo',
      },
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(result.status, result.stderr).toBe(0);
    expect(await getDb().select().from(patients)).toHaveLength(6);
  }, 60_000);
});
