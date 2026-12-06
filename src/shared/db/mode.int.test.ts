import { spawnSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { users } from '@/modules/auth/schema';
import { createUser } from '@/modules/auth/service';
import { patients } from '@/modules/patients/schema';
import { getConfig } from '../config/env';
import { EXAMPLE_PATIENTS, seedExampleData } from '../demo/example-data';
import { resetDemo } from '../demo/reset';
import { seedDemo } from '../demo/seed';
import { logger } from '../logger';
import { databaseStartupProblems } from '../startup';
import { getDb } from './client';
import { databaseMode } from './mode-schema';
import { readDatabaseMode } from './mode';

/**
 * The database's own mark (CLAUDE.md, section 14): the demo seed writes "demo", a start with
 * DEMO_MODE=false writes "production". The reset and the seed only run on a "demo" database,
 * and the demo never starts on a "production" one, so a demo pointed at the production
 * database can never erase it.
 */

const now = new Date();
const production = { demoMode: false, messagingProvider: 'email' } as const;
const demo = { demoMode: true, messagingProvider: 'demo' } as const;

async function markProduction() {
  await getDb().insert(databaseMode).values({ mode: 'production' });
}

function quietErrors() {
  return vi.spyOn(logger, 'error').mockImplementation(() => {});
}

describe('database mode mark', () => {
  it('is written as "demo" by the seed, and the reset keeps it', async () => {
    expect(await readDatabaseMode(getDb())).toBeNull();
    await seedDemo(getDb(), { demoMode: true });
    expect(await readDatabaseMode(getDb())).toBe('demo');
    expect(await resetDemo(getConfig(), now)).toEqual({ ok: true });
    expect(await readDatabaseMode(getDb())).toBe('demo');
  });

  it('allows only one row and only "demo" or "production"', async () => {
    await getDb().insert(databaseMode).values({ mode: 'demo' });
    await expect(getDb().insert(databaseMode).values({ mode: 'production' })).rejects.toThrow();
    await expect(
      getDb().execute(`INSERT INTO database_mode (singleton, mode) VALUES (false, 'demo')`),
    ).rejects.toThrow();
  });
});

describe('a written mark is never overwritten', () => {
  it.each(['demo', 'production'] as const)(
    'a database marked "%s" keeps its mark through every start, seed and reset',
    async (mark) => {
      await getDb().insert(databaseMode).values({ mode: mark });
      const [before] = await getDb().select().from(databaseMode);
      const error = quietErrors();
      try {
        await databaseStartupProblems(demo, getDb());
        await databaseStartupProblems(production, getDb());
        await seedDemo(getDb(), { demoMode: true }).catch(() => {}); // refused on "production"
        await resetDemo(getConfig(), now); // refused on "production"
        await databaseStartupProblems(production, getDb());
        await seedDemo(getDb(), { demoMode: true }).catch(() => {});
      } finally {
        error.mockRestore();
      }
      expect(await getDb().select().from(databaseMode)).toEqual([before]);
    },
  );
});

describe('the seed', () => {
  it('refuses a database marked "production" and creates nothing', async () => {
    await markProduction();
    await expect(seedDemo(getDb(), { demoMode: true })).rejects.toThrow(/produção/);
    expect(await getDb().select().from(users)).toEqual([]);
    expect(await readDatabaseMode(getDb())).toBe('production');
  });

  it('refuses an unmarked database that has a user who is not fictitious', async () => {
    await createUser({ email: 'real@example.org', name: 'R', role: 'owner', password: 'x' });
    await expect(seedDemo(getDb(), { demoMode: true })).rejects.toThrow(/não é fictício/);
    expect(await getDb().select().from(users)).toHaveLength(1);
    expect(await readDatabaseMode(getDb())).toBeNull();
  });

  it('as a script, ends with code 1 on a database marked "production"', async () => {
    await markProduction();
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/seed.ts'], {
      cwd: process.cwd(),
      env: { ...process.env, DEMO_MODE: 'true', MESSAGING_PROVIDER: 'demo' },
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('marcado como produção');
    expect(await getDb().select().from(users)).toEqual([]);
  }, 60_000);
});

describe('the reset', () => {
  it('refuses a database marked "production": nothing is erased, the error is logged', async () => {
    await seedDemo(getDb(), { demoMode: true });
    await seedExampleData(getDb(), getConfig(), now);
    await getDb().update(databaseMode).set({ mode: 'production' });
    const error = quietErrors();
    try {
      expect(await resetDemo(getConfig(), now)).toEqual({
        ok: false,
        reason: 'not_demo_database',
      });
      expect(error).toHaveBeenCalledWith('demo reset refused: not a demo database', {
        reason: 'mode',
        mode: 'production',
      });
    } finally {
      error.mockRestore();
    }
    expect(await getDb().select().from(patients)).toHaveLength(EXAMPLE_PATIENTS.length);
    expect(await getDb().select().from(users)).toHaveLength(2);
  });

  it('refuses an unmarked database (run the seed first)', async () => {
    await getDb().insert(patients).values({ name: 'Paciente Teste', phone: '+5500900009999' });
    const error = quietErrors();
    try {
      expect(await resetDemo(getConfig(), now)).toEqual({
        ok: false,
        reason: 'not_demo_database',
      });
      expect(error).toHaveBeenCalledWith('demo reset refused: not a demo database', {
        reason: 'mode',
        mode: null,
      });
    } finally {
      error.mockRestore();
    }
    expect(await getDb().select().from(patients)).toHaveLength(1);
  });
});

describe('the start', () => {
  it('outside the demo, marks an unmarked database as "production"', async () => {
    expect(await databaseStartupProblems(production, getDb())).toEqual([]);
    expect(await readDatabaseMode(getDb())).toBe('production');
  });

  it('the demo refuses to start on a database marked "production"', async () => {
    await markProduction();
    expect(await databaseStartupProblems(demo, getDb())).toEqual([
      expect.stringContaining('marcado como produção'),
    ]);
  });

  it('the demo starts on a database marked "demo" or not marked yet, and never marks it', async () => {
    expect(await databaseStartupProblems(demo, getDb())).toEqual([]);
    expect(await readDatabaseMode(getDb())).toBeNull();
    await seedDemo(getDb(), { demoMode: true });
    expect(await databaseStartupProblems(demo, getDb())).toEqual([]);
  });

  it('outside the demo, refuses a database marked "demo" and keeps the mark', async () => {
    await getDb().insert(databaseMode).values({ mode: 'demo' });
    expect(await databaseStartupProblems(production, getDb())).toEqual([
      expect.stringContaining('marcado como demonstração'),
    ]);
    expect(await readDatabaseMode(getDb())).toBe('demo');
  });
});
