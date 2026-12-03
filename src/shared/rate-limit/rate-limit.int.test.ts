import { describe, expect, it } from 'vitest';
import { getDb } from '../db/client';
import { consumeRateLimit, pruneRateLimits, rateLimitKey, refundRateLimit } from './rate-limit';
import { rateLimits } from './schema';

const rule = { limit: 2, windowSeconds: 60 };
const t0 = new Date('2026-12-03T12:00:10Z');

describe('postgres rate limit', () => {
  it('allows up to the limit inside a window, then blocks', async () => {
    const results = [];
    for (let i = 0; i < 3; i++) results.push(await consumeRateLimit('k', rule, t0));
    expect(results.map((r) => r.allowed)).toEqual([true, true, false]);
    expect(results[2]!.retryAfterSeconds).toBe(50);
  });

  it('starts over in the next window', async () => {
    for (let i = 0; i < 3; i++) await consumeRateLimit('k', rule, t0);
    const next = await consumeRateLimit('k', rule, new Date('2026-12-03T12:01:00Z'));
    expect(next).toMatchObject({ allowed: true, remaining: 1 });
  });

  it('counts concurrent hits without losing any', async () => {
    await Promise.all(Array.from({ length: 10 }, () => consumeRateLimit('burst', rule, t0)));
    const [row] = await getDb().select({ count: rateLimits.count }).from(rateLimits);
    expect(row?.count).toBe(10);
  });

  it('refund gives one hit back, never below zero, only in its own window', async () => {
    const first = await consumeRateLimit('r', rule, t0);
    await consumeRateLimit('r', rule, t0);
    await refundRateLimit('r', first.windowStart);
    expect(await consumeRateLimit('r', rule, t0)).toMatchObject({ allowed: true, remaining: 0 });

    await refundRateLimit('r', new Date('2026-12-03T11:00:00Z'));
    for (let i = 0; i < 5; i++) await refundRateLimit('r', first.windowStart);
    const [row] = await getDb().select({ count: rateLimits.count }).from(rateLimits);
    expect(row?.count).toBe(0);
  });

  it('keys never contain the raw value', () => {
    const key = rateLimitKey('login:ip', '203.0.113.7', 's'.repeat(32));
    expect(key).toMatch(/^login:ip:[0-9a-f]{32}$/);
    expect(key).not.toContain('203.0.113.7');
  });

  it('prunes old windows', async () => {
    await consumeRateLimit('old', rule, new Date('2026-12-01T00:00:00Z'));
    await consumeRateLimit('new', rule, t0);
    await pruneRateLimits(new Date('2026-12-02T00:00:00Z'));
    const keys = (await getDb().select({ key: rateLimits.key }).from(rateLimits)).map((r) => r.key);
    expect(keys).toEqual(['new']);
  });
});
