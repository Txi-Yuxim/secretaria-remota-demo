import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auditLog } from '@/modules/audit/schema';
import { getDb } from '@/shared/db/client';
import { seedDemo } from '@/shared/demo/seed';
import { DEMO_USERS } from './demo-users';
import { sessions } from './schema';
import {
  assertRole,
  createUser,
  getSessionUser,
  loginSlowdownMs,
  loginWithPassword,
  logout,
  SESSION_TTL_HOURS,
} from './service';

const limits = {
  windowSeconds: 900,
  maxAttemptsPerIp: 30,
  maxFailuresPerEmailIp: 5,
  slowdownAfterFailuresPerEmail: 3,
  maxSlowdownMs: 2000,
};
const demoConfig = { demoMode: true, rateLimitSecret: 'x'.repeat(32), loginLimits: limits };
const productionConfig = { ...demoConfig, demoMode: false };
const now = new Date('2026-12-03T12:00:00Z');
const password = 'uma senha longa de teste';

async function actions() {
  const rows = await getDb().select({ action: auditLog.action }).from(auditLog);
  return rows.map((row) => row.action);
}

describe('password login', () => {
  it('creates a session, records the audit entry and resolves the user from the token', async () => {
    const user = await createUser({
      email: 'Medica@Example.com',
      name: 'Dra. Teste',
      role: 'owner',
      password,
    });

    const result = await loginWithPassword(
      { email: ' medica@example.COM ', password, ip: '203.0.113.1', now },
      demoConfig,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.user).toEqual(user);
    expect(result.expiresAt.getTime() - now.getTime()).toBe(SESSION_TTL_HOURS * 3600_000);
    await expect(getSessionUser(result.token, now)).resolves.toEqual(user);
    expect(await actions()).toEqual(['auth.login.succeeded']);
  });

  it('stores only a hash of the session token', async () => {
    await createUser({ email: 'a@example.com', name: 'A', role: 'staff', password });
    const result = await loginWithPassword(
      { email: 'a@example.com', password, ip: 'ip', now },
      demoConfig,
    );
    if (!result.ok) throw new Error('login failed');
    const stored = await getDb().select({ id: sessions.id }).from(sessions);
    expect(stored).toHaveLength(1);
    expect(stored[0]!.id).not.toBe(result.token);
  });

  it('rejects a wrong password and an unknown e-mail the same way', async () => {
    await createUser({ email: 'a@example.com', name: 'A', role: 'staff', password });

    const wrong = await loginWithPassword(
      { email: 'a@example.com', password: 'nope', ip: 'ip', now },
      demoConfig,
    );
    const unknown = await loginWithPassword(
      { email: 'b@example.com', password, ip: 'ip', now },
      demoConfig,
    );

    expect(wrong).toEqual({ ok: false, reason: 'invalid_credentials' });
    expect(unknown).toEqual({ ok: false, reason: 'invalid_credentials' });
    expect(await actions()).toEqual(['auth.login.failed', 'auth.login.failed']);
  });

  it('rejects disabled users', async () => {
    const user = await createUser({ email: 'a@example.com', name: 'A', role: 'staff', password });
    const { users } = await import('./schema');
    await getDb().update(users).set({ disabledAt: now }).where(eq(users.id, user.id));
    const result = await loginWithPassword(
      { email: 'a@example.com', password, ip: 'ip', now },
      demoConfig,
    );
    expect(result).toEqual({ ok: false, reason: 'invalid_credentials' });
  });

  it('demands the second factor outside demo mode and creates no session', async () => {
    await createUser({ email: 'a@example.com', name: 'A', role: 'owner', password });
    const result = await loginWithPassword(
      { email: 'a@example.com', password, ip: 'ip', now },
      productionConfig,
    );
    expect(result).toEqual({ ok: false, reason: 'two_factor_required' });
    expect(await getDb().select().from(sessions)).toEqual([]);
  });
});

describe('login limits', () => {
  const sleeps: number[] = [];
  const deps = {
    sleep: async (ms: number) => {
      sleeps.push(ms);
    },
  };
  const attempt = (pw: string, ip: string, at = now, email = 'a@example.com') =>
    loginWithPassword({ email, password: pw, ip, now: at }, demoConfig, undefined, deps);

  beforeEach(async () => {
    sleeps.length = 0;
    await createUser({ email: 'a@example.com', name: 'A', role: 'staff', password });
  });

  it('blocks an e-mail+IP pair after too many failures, even with the right password', async () => {
    for (let i = 0; i < limits.maxFailuresPerEmailIp; i++) await attempt('nope', 'ip-a');
    await expect(attempt(password, 'ip-a')).resolves.toEqual({
      ok: false,
      reason: 'rate_limited',
    });
    expect(await actions()).toContain('auth.login.rate_limited');

    const later = new Date(now.getTime() + limits.windowSeconds * 1000);
    expect((await attempt(password, 'ip-a', later)).ok).toBe(true);
  });

  it('never locks the account for someone on another IP', async () => {
    for (let i = 0; i < limits.maxFailuresPerEmailIp * 2; i++) await attempt('nope', 'attacker');
    expect((await attempt(password, 'owner-ip')).ok).toBe(true);
  });

  it('blocks an IP after too many attempts, whatever the e-mail', async () => {
    for (let i = 0; i < limits.maxAttemptsPerIp; i++) {
      await attempt('nope', 'ip-b', now, `user${i}@example.com`);
    }
    await expect(attempt(password, 'ip-b')).resolves.toEqual({
      ok: false,
      reason: 'rate_limited',
    });
    expect((await attempt(password, 'ip-c')).ok).toBe(true);
  });

  it('does not count successful logins toward the pair limit (shared demo account)', async () => {
    for (let i = 0; i < limits.maxFailuresPerEmailIp * 3; i++) {
      expect((await attempt(password, 'same-office')).ok).toBe(true);
    }
  });

  it('still counts the failures that come between successful logins', async () => {
    for (let i = 0; i < limits.maxFailuresPerEmailIp; i++) {
      expect((await attempt(password, 'ip-d')).ok).toBe(true);
      await attempt('nope', 'ip-d');
    }
    await expect(attempt(password, 'ip-d')).resolves.toEqual({
      ok: false,
      reason: 'rate_limited',
    });
  });

  it('slows down an e-mail attacked from many IPs, but never blocks it', async () => {
    const failures = limits.slowdownAfterFailuresPerEmail + 6;
    for (let i = 0; i < failures; i++) {
      await expect(attempt('nope', `bot-${i}`)).resolves.toEqual({
        ok: false,
        reason: 'invalid_credentials',
      });
    }
    expect(sleeps).toEqual([250, 500, 1000, 2000, 2000, 2000]);

    const result = await attempt(password, 'owner-ip');
    expect(result.ok).toBe(true);
    expect(sleeps.at(-1)).toBe(limits.maxSlowdownMs);
  });

  it('does not slow down an e-mail below the failure threshold', async () => {
    for (let i = 0; i < limits.slowdownAfterFailuresPerEmail - 1; i++) {
      await attempt('nope', `x-${i}`);
    }
    await attempt(password, 'owner-ip');
    expect(sleeps).toEqual([]);
  });
});

describe('loginSlowdownMs', () => {
  it('is zero below the threshold, then doubles up to the ceiling', () => {
    const l = { ...limits, slowdownAfterFailuresPerEmail: 10, maxSlowdownMs: 5000 };
    expect([0, 9, 10, 11, 12, 14, 1000].map((n) => loginSlowdownMs(n, l))).toEqual([
      0, 0, 250, 500, 1000, 4000, 5000,
    ]);
  });
});

describe('sessions', () => {
  async function loggedIn() {
    await createUser({ email: 'a@example.com', name: 'A', role: 'staff', password });
    const result = await loginWithPassword(
      { email: 'a@example.com', password, ip: 'ip', now },
      demoConfig,
    );
    if (!result.ok) throw new Error('login failed');
    return result;
  }

  it('expires after the TTL', async () => {
    const { token, expiresAt } = await loggedIn();
    await expect(getSessionUser(token, new Date(expiresAt.getTime() - 1))).resolves.not.toBeNull();
    await expect(getSessionUser(token, expiresAt)).resolves.toBeNull();
  });

  it('ignores unknown tokens', async () => {
    await loggedIn();
    await expect(getSessionUser('forged-token', now)).resolves.toBeNull();
  });

  it('logout deletes the session and is audited', async () => {
    const { token } = await loggedIn();
    await logout(token, now);
    await expect(getSessionUser(token, now)).resolves.toBeNull();
    expect(await actions()).toEqual(['auth.login.succeeded', 'auth.logout']);
  });
});

describe('login and logout are atomic with their audit entry', () => {
  // A trigger makes the audit insert fail, standing in for a crash between the two writes.
  async function failAuditFor(action: string) {
    await getDb().execute(
      sql.raw(`
        CREATE FUNCTION fail_audit() RETURNS trigger AS $$
        BEGIN RAISE EXCEPTION 'audit down'; END $$ LANGUAGE plpgsql;
        CREATE TRIGGER fail_audit BEFORE INSERT ON audit_log
          FOR EACH ROW WHEN (NEW.action = '${action}') EXECUTE FUNCTION fail_audit();
      `),
    );
  }

  afterEach(async () => {
    await getDb().execute(
      sql.raw(`DROP TRIGGER IF EXISTS fail_audit ON audit_log;
               DROP FUNCTION IF EXISTS fail_audit();`),
    );
  });

  it('creates no session when the audit entry cannot be written', async () => {
    await createUser({ email: 'a@example.com', name: 'A', role: 'staff', password });
    await failAuditFor('auth.login.succeeded');
    await expect(
      loginWithPassword({ email: 'a@example.com', password, ip: 'ip', now }, demoConfig),
    ).rejects.toThrow();
    expect(await getDb().select().from(sessions)).toEqual([]);
  });

  it('keeps the session when the logout audit entry cannot be written', async () => {
    await createUser({ email: 'a@example.com', name: 'A', role: 'staff', password });
    const result = await loginWithPassword(
      { email: 'a@example.com', password, ip: 'ip', now },
      demoConfig,
    );
    if (!result.ok) throw new Error('login failed');
    await failAuditFor('auth.logout');
    await expect(logout(result.token, now)).rejects.toThrow();
    await expect(getSessionUser(result.token, now)).resolves.not.toBeNull();
  });
});

describe('fictitious demo users', () => {
  it('cannot log in outside demo mode, even with the right password', async () => {
    await seedDemo(getDb(), { demoMode: true });
    for (const demoUser of Object.values(DEMO_USERS)) {
      const input = { email: demoUser.email, password: demoUser.password, ip: 'ip', now };
      await expect(loginWithPassword(input, productionConfig)).resolves.toEqual({
        ok: false,
        reason: 'invalid_credentials',
      });
      expect((await loginWithPassword(input, demoConfig)).ok).toBe(true);
    }
    const failed = await getDb()
      .select({ metadata: auditLog.metadata })
      .from(auditLog)
      .where(eq(auditLog.action, 'auth.login.failed'));
    expect(failed.map((row) => row.metadata?.reason)).toEqual([
      'demo_user_outside_demo',
      'demo_user_outside_demo',
    ]);
  });
});

describe('roles', () => {
  it('assertRole allows listed roles and throws otherwise', () => {
    const staff = { id: '1', name: 'S', email: 's@example.com', role: 'staff' as const };
    expect(() => assertRole(staff, ['owner', 'staff'])).not.toThrow();
    expect(() => assertRole(staff, ['owner'])).toThrow('Forbidden');
  });
});
