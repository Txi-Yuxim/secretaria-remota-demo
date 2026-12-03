import { describe, expect, it } from 'vitest';
import { createUser } from '@/modules/auth/service';
import { getDb } from './db/client';
import { seedDemo } from './demo/seed';
import { databaseStartupProblems } from './startup';

describe('databaseStartupProblems', () => {
  it('refuses to start outside demo mode while a fictitious user exists', async () => {
    await seedDemo(getDb(), { demoMode: true });
    expect(await databaseStartupProblems({ demoMode: false }, getDb())).toEqual([
      expect.stringContaining('usuário fictício'),
    ]);
  });

  it('accepts real users outside demo mode', async () => {
    await createUser({ email: 'medica.real@example.org', name: 'R', role: 'owner', password: 'x' });
    expect(await databaseStartupProblems({ demoMode: false }, getDb())).toEqual([]);
  });

  it('accepts the fictitious users in demo mode', async () => {
    await seedDemo(getDb(), { demoMode: true });
    expect(await databaseStartupProblems({ demoMode: true }, getDb())).toEqual([]);
  });
});
