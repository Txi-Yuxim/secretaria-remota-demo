import { and, eq, gt, isNull } from 'drizzle-orm';
import { recordAudit } from '@/modules/audit/audit';
import type { AppConfig } from '@/shared/config/env';
import { randomToken, sha256Hex } from '@/shared/crypto';
import { getDb } from '@/shared/db/client';
import type { DbOrTx } from '@/shared/db/types';
import { consumeRateLimit, rateLimitKey, refundRateLimit } from '@/shared/rate-limit/rate-limit';
import { hashPassword, verifyPassword } from './password';
import { sessions, users, type UserRole } from './schema';
import { isTwoFactorRequired } from './two-factor';

export const SESSION_TTL_HOURS = 12;
export const LOGIN_LIMITS = {
  perEmail: { limit: 5, windowSeconds: 15 * 60 },
  perIp: { limit: 30, windowSeconds: 15 * 60 },
} as const;

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export type LoginResult =
  | { ok: true; token: string; expiresAt: Date; user: SessionUser }
  | { ok: false; reason: 'invalid_credentials' | 'rate_limited' | 'two_factor_required' };

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function createUser(
  input: { email: string; name: string; role: UserRole; password: string },
  db: DbOrTx = getDb(),
): Promise<SessionUser> {
  const [user] = await db
    .insert(users)
    .values({
      email: normalizeEmail(input.email),
      name: input.name,
      role: input.role,
      passwordHash: await hashPassword(input.password),
    })
    .returning({ id: users.id, name: users.name, email: users.email, role: users.role });
  if (!user) throw new Error('User insert returned nothing');
  return user;
}

/** Hash used when the e-mail does not exist, so timing does not reveal valid accounts. */
let dummyHash: Promise<string> | undefined;

export async function loginWithPassword(
  input: { email: string; password: string; ip: string; now: Date },
  config: Pick<AppConfig, 'demoMode' | 'rateLimitSecret'>,
  db: DbOrTx = getDb(),
): Promise<LoginResult> {
  const email = normalizeEmail(input.email);
  const emailKey = rateLimitKey('login:email', email, config.rateLimitSecret);

  // The IP limit counts every attempt. The e-mail limit only counts failures: a successful
  // login gives its hit back below, so many people using the same (demo) account are not locked out.
  const [byIp, byEmail] = [
    await consumeRateLimit(
      rateLimitKey('login:ip', input.ip, config.rateLimitSecret),
      LOGIN_LIMITS.perIp,
      input.now,
      db,
    ),
    await consumeRateLimit(emailKey, LOGIN_LIMITS.perEmail, input.now, db),
  ];
  if (!byIp.allowed || !byEmail.allowed) {
    await recordAudit(
      { actor: { type: 'public' }, action: 'auth.login.rate_limited', at: input.now },
      db,
    );
    return { ok: false, reason: 'rate_limited' };
  }

  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.email, email), isNull(users.disabledAt)))
    .limit(1);

  dummyHash ??= hashPassword(randomToken());
  const valid = await verifyPassword(input.password, user?.passwordHash ?? (await dummyHash));
  if (!user || !valid) {
    await recordAudit(
      {
        actor: user ? { type: 'user', userId: user.id } : { type: 'public' },
        action: 'auth.login.failed',
        entityType: user ? 'user' : undefined,
        entityId: user?.id,
        at: input.now,
      },
      db,
    );
    return { ok: false, reason: 'invalid_credentials' };
  }

  await refundRateLimit(emailKey, byEmail.windowStart, db);

  if (isTwoFactorRequired(config)) {
    // TOTP verification arrives in M0; production refuses to start until then.
    return { ok: false, reason: 'two_factor_required' };
  }

  const token = randomToken();
  const expiresAt = new Date(input.now.getTime() + SESSION_TTL_HOURS * 60 * 60 * 1000);
  await db.insert(sessions).values({
    id: sha256Hex(token),
    userId: user.id,
    createdAt: input.now,
    expiresAt,
  });
  await recordAudit(
    {
      actor: { type: 'user', userId: user.id },
      action: 'auth.login.succeeded',
      entityType: 'user',
      entityId: user.id,
      at: input.now,
    },
    db,
  );
  return {
    ok: true,
    token,
    expiresAt,
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
  };
}

export async function getSessionUser(
  token: string,
  now: Date,
  db: DbOrTx = getDb(),
): Promise<SessionUser | null> {
  const [row] = await db
    .select({ id: users.id, name: users.name, email: users.email, role: users.role })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(eq(sessions.id, sha256Hex(token)), gt(sessions.expiresAt, now), isNull(users.disabledAt)),
    )
    .limit(1);
  return row ?? null;
}

export async function logout(token: string, now: Date, db: DbOrTx = getDb()): Promise<void> {
  const [deleted] = await db
    .delete(sessions)
    .where(eq(sessions.id, sha256Hex(token)))
    .returning({ userId: sessions.userId });
  if (deleted) {
    await recordAudit(
      {
        actor: { type: 'user', userId: deleted.userId },
        action: 'auth.logout',
        entityType: 'user',
        entityId: deleted.userId,
        at: now,
      },
      db,
    );
  }
}

/** Role check for server code. Throws so a missing check fails loudly. */
export function assertRole(user: SessionUser, allowed: readonly UserRole[]): void {
  if (!allowed.includes(user.role)) throw new Error('Forbidden');
}
