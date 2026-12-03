import { and, eq, gt, isNull } from 'drizzle-orm';
import { recordAudit } from '@/modules/audit/audit';
import type { AppConfig, LoginLimits } from '@/shared/config/env';
import { randomToken, sha256Hex } from '@/shared/crypto';
import { getDb } from '@/shared/db/client';
import type { DbOrTx } from '@/shared/db/types';
import {
  consumeRateLimit,
  countRateLimit,
  rateLimitKey,
  refundRateLimit,
} from '@/shared/rate-limit/rate-limit';
import { isDemoUserEmail } from './demo-users';
import { hashPassword, verifyPassword } from './password';
import { sessions, users, type UserRole } from './schema';
import { isTwoFactorRequired } from './two-factor';

export const SESSION_TTL_HOURS = 12;

/** First wait once an e-mail passes its failure threshold; it doubles on each further failure. */
const SLOWDOWN_BASE_MS = 250;

/**
 * Wait before checking a password for an e-mail that already failed `failures` times in the
 * window, from any IP. Slows down attacks spread over many IPs without ever locking the account.
 */
export function loginSlowdownMs(failures: number, limits: LoginLimits): number {
  const excess = failures - limits.slowdownAfterFailuresPerEmail;
  if (excess < 0) return 0;
  return Math.min(SLOWDOWN_BASE_MS * 2 ** Math.min(excess, 20), limits.maxSlowdownMs);
}

export interface LoginDeps {
  sleep: (ms: number) => Promise<void>;
}

const realDeps: LoginDeps = {
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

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
  config: Pick<AppConfig, 'demoMode' | 'rateLimitSecret' | 'loginLimits'>,
  db: DbOrTx = getDb(),
  deps: LoginDeps = realDeps,
): Promise<LoginResult> {
  const email = normalizeEmail(input.email);
  const limits = config.loginLimits;
  const window = { windowSeconds: limits.windowSeconds };
  const secret = config.rateLimitSecret;
  const pairKey = rateLimitKey(
    'login:email-ip',
    `${email}
${input.ip}`,
    secret,
  );
  const emailKey = rateLimitKey('login:email', email, secret);

  // Blocking limits: every attempt per IP, and failures per e-mail+IP pair (a successful login
  // gives its hit back below). Neither can lock an account for people on other IPs.
  const byIp = await consumeRateLimit(
    rateLimitKey('login:ip', input.ip, secret),
    { ...window, limit: limits.maxAttemptsPerIp },
    input.now,
    db,
  );
  const byPair = await consumeRateLimit(
    pairKey,
    { ...window, limit: limits.maxFailuresPerEmailIp },
    input.now,
    db,
  );
  if (!byIp.allowed || !byPair.allowed) {
    await recordAudit(
      { actor: { type: 'public' }, action: 'auth.login.rate_limited', at: input.now },
      db,
    );
    return { ok: false, reason: 'rate_limited' };
  }

  // The e-mail as a whole is only ever slowed down, never blocked.
  const emailFailures = await countRateLimit(emailKey, { ...window, limit: 0 }, input.now, db);
  const slowdown = loginSlowdownMs(emailFailures, limits);
  if (slowdown > 0) await deps.sleep(slowdown);

  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.email, email), isNull(users.disabledAt)))
    .limit(1);

  dummyHash ??= hashPassword(randomToken());
  const valid = await verifyPassword(input.password, user?.passwordHash ?? (await dummyHash));
  // The fictitious demo users never log in outside DEMO_MODE, even with the right password.
  const demoUserRefused = !!user && !config.demoMode && isDemoUserEmail(user.email);
  if (!user || !valid || demoUserRefused) {
    await consumeRateLimit(emailKey, { ...window, limit: 0 }, input.now, db);
    await recordAudit(
      {
        actor: user ? { type: 'user', userId: user.id } : { type: 'public' },
        action: 'auth.login.failed',
        entityType: user ? 'user' : undefined,
        entityId: user?.id,
        metadata: {
          ...(slowdown > 0 ? { slowdownMs: slowdown } : {}),
          ...(demoUserRefused ? { reason: 'demo_user_outside_demo' } : {}),
        },
        at: input.now,
      },
      db,
    );
    return { ok: false, reason: 'invalid_credentials' };
  }

  await refundRateLimit(pairKey, byPair.windowStart, db);

  if (isTwoFactorRequired(config)) {
    // TOTP verification arrives in M0; production refuses to start until then.
    return { ok: false, reason: 'two_factor_required' };
  }

  const token = randomToken();
  const expiresAt = new Date(input.now.getTime() + SESSION_TTL_HOURS * 60 * 60 * 1000);
  // Session and audit entry together: never a session without its audit trail.
  await db.transaction(async (tx) => {
    await tx.insert(sessions).values({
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
      tx,
    );
  });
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
  await db.transaction(async (tx) => {
    const [deleted] = await tx
      .delete(sessions)
      .where(eq(sessions.id, sha256Hex(token)))
      .returning({ userId: sessions.userId });
    if (!deleted) return;
    await recordAudit(
      {
        actor: { type: 'user', userId: deleted.userId },
        action: 'auth.logout',
        entityType: 'user',
        entityId: deleted.userId,
        at: now,
      },
      tx,
    );
  });
}

/** Role check for server code. Throws so a missing check fails loudly. */
export function assertRole(user: SessionUser, allowed: readonly UserRole[]): void {
  if (!allowed.includes(user.role)) throw new Error('Forbidden');
}
