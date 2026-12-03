import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { auditLog } from '@/modules/audit/schema';
import { getDb } from '@/shared/db/client';
import { sessions } from './schema';
import {
  assertRole,
  createUser,
  getSessionUser,
  LOGIN_LIMITS,
  loginWithPassword,
  logout,
  SESSION_TTL_HOURS,
} from './service';

const demoConfig = { demoMode: true, rateLimitSecret: 'x'.repeat(32) };
const productionConfig = { demoMode: false, rateLimitSecret: 'x'.repeat(32) };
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

  it('locks an e-mail after too many attempts, even with the right password', async () => {
    await createUser({ email: 'a@example.com', name: 'A', role: 'staff', password });
    for (let i = 0; i < LOGIN_LIMITS.perEmail.limit; i++) {
      await loginWithPassword(
        { email: 'a@example.com', password: 'nope', ip: `ip-${i}`, now },
        demoConfig,
      );
    }
    const result = await loginWithPassword(
      { email: 'a@example.com', password, ip: 'other', now },
      demoConfig,
    );
    expect(result).toEqual({ ok: false, reason: 'rate_limited' });

    const later = new Date(now.getTime() + LOGIN_LIMITS.perEmail.windowSeconds * 1000);
    const afterWindow = await loginWithPassword(
      { email: 'a@example.com', password, ip: 'other', now: later },
      demoConfig,
    );
    expect(afterWindow.ok).toBe(true);
  });

  it('does not count successful logins toward the e-mail limit (shared demo account)', async () => {
    await createUser({ email: 'a@example.com', name: 'A', role: 'staff', password });
    for (let i = 0; i < LOGIN_LIMITS.perEmail.limit * 3; i++) {
      const result = await loginWithPassword(
        { email: 'a@example.com', password, ip: `visitor-${i}`, now },
        demoConfig,
      );
      expect(result.ok).toBe(true);
    }
  });

  it('still counts the failures that come between successful logins', async () => {
    await createUser({ email: 'a@example.com', name: 'A', role: 'staff', password });
    const attempt = (pw: string, i: number) =>
      loginWithPassword({ email: 'a@example.com', password: pw, ip: `ip-${i}`, now }, demoConfig);
    for (let i = 0; i < LOGIN_LIMITS.perEmail.limit; i++) {
      expect((await attempt(password, i)).ok).toBe(true);
      await attempt('nope', i);
    }
    await expect(attempt(password, 99)).resolves.toEqual({ ok: false, reason: 'rate_limited' });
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

describe('roles', () => {
  it('assertRole allows listed roles and throws otherwise', () => {
    const staff = { id: '1', name: 'S', email: 's@example.com', role: 'staff' as const };
    expect(() => assertRole(staff, ['owner', 'staff'])).not.toThrow();
    expect(() => assertRole(staff, ['owner'])).toThrow('Forbidden');
  });
});
