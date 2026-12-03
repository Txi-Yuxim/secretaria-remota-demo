import { and, eq, lt, sql } from 'drizzle-orm';
import { hmacHex } from '../crypto';
import { getDb } from '../db/client';
import type { DbOrTx } from '../db/types';
import { rateLimits } from './schema';

export interface RateLimitRule {
  limit: number;
  windowSeconds: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  /** Start of the window the hit was counted in; pass it to `refundRateLimit`. */
  windowStart: Date;
}

/** Builds a key that never stores the raw value (IP, e-mail). */
export function rateLimitKey(scope: string, value: string, secret: string): string {
  return `${scope}:${hmacHex(secret, value).slice(0, 32)}`;
}

function windowStartOf(now: Date, rule: RateLimitRule): Date {
  const windowMs = rule.windowSeconds * 1000;
  return new Date(Math.floor(now.getTime() / windowMs) * windowMs);
}

/** Counts one hit in the current fixed window and says whether it is within the limit. */
export async function consumeRateLimit(
  key: string,
  rule: RateLimitRule,
  now: Date,
  db: DbOrTx = getDb(),
): Promise<RateLimitResult> {
  const windowMs = rule.windowSeconds * 1000;
  const windowStart = windowStartOf(now, rule);
  const [row] = await db
    .insert(rateLimits)
    .values({ key, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: [rateLimits.key, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + 1` },
    })
    .returning({ count: rateLimits.count });
  const count = row?.count ?? 1;
  return {
    allowed: count <= rule.limit,
    remaining: Math.max(0, rule.limit - count),
    retryAfterSeconds: Math.ceil((windowStart.getTime() + windowMs - now.getTime()) / 1000),
    windowStart,
  };
}

/** Hits counted so far in the current window, without counting a new one. */
export async function countRateLimit(
  key: string,
  rule: RateLimitRule,
  now: Date,
  db: DbOrTx = getDb(),
): Promise<number> {
  const [row] = await db
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(and(eq(rateLimits.key, key), eq(rateLimits.windowStart, windowStartOf(now, rule))));
  return row?.count ?? 0;
}

/**
 * Takes back one hit counted by `consumeRateLimit`, for limits that should only count
 * failures (e.g. a successful login). Counting first and refunding later keeps the limit
 * exact under concurrent requests.
 */
export async function refundRateLimit(
  key: string,
  windowStart: Date,
  db: DbOrTx = getDb(),
): Promise<void> {
  await db
    .update(rateLimits)
    .set({ count: sql`greatest(${rateLimits.count} - 1, 0)` })
    .where(and(eq(rateLimits.key, key), eq(rateLimits.windowStart, windowStart)));
}

/** Deletes counters whose window started before `before`. Called by maintenance jobs. */
export async function pruneRateLimits(before: Date, db: DbOrTx = getDb()): Promise<void> {
  await db.delete(rateLimits).where(lt(rateLimits.windowStart, before));
}
