import { describe, expect, it } from 'vitest';
import { DEMO_USERS } from '@/modules/auth/demo-users';
import { users } from '@/modules/auth/schema';
import { loginWithPassword } from '@/modules/auth/service';
import { getConfig } from '../config/env';
import { getDb } from '../db/client';
import { isDemoSafeEmail } from './guards';
import { seedDemo } from './seed';

describe('demo seed', () => {
  it('refuses to run outside demo mode and creates nothing', async () => {
    await expect(seedDemo(getDb(), { demoMode: false })).rejects.toThrow(/DEMO_MODE=true/);
    expect(await getDb().select().from(users)).toEqual([]);
  });

  it('creates both fictitious users, is idempotent, and their demo passwords work', async () => {
    await seedDemo(getDb(), { demoMode: true });
    await seedDemo(getDb(), { demoMode: true });

    const rows = await getDb().select().from(users);
    expect(rows.map((u) => u.role).sort()).toEqual(['owner', 'staff']);
    expect(rows.every((u) => isDemoSafeEmail(u.email))).toBe(true);

    for (const demoUser of Object.values(DEMO_USERS)) {
      const result = await loginWithPassword(
        { email: demoUser.email, password: demoUser.password, ip: 'ip', now: new Date() },
        { demoMode: true, rateLimitSecret: 'x'.repeat(32), loginLimits: getConfig().loginLimits },
      );
      expect(result.ok).toBe(true);
    }
  });
});
