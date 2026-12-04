import { describe, expect, it } from 'vitest';
import { getDb } from '../db/client';
import { hitPanelPageLimit, hitRateLimit, RATE_LIMITS } from './policies';
import { rateLimits } from './schema';

const config = { rateLimitSecret: 's'.repeat(40) };
const now = new Date('2026-12-04T12:00:05Z');

describe('rate-limit policies', () => {
  it('panel actions: blocked per IP after the limit, other IPs unaffected', async () => {
    const { limit } = RATE_LIMITS.panelAction;
    for (let i = 0; i < limit; i++) {
      expect((await hitRateLimit('panelAction', '203.0.113.1', now, config)).allowed).toBe(true);
    }
    expect((await hitRateLimit('panelAction', '203.0.113.1', now, config)).allowed).toBe(false);
    expect((await hitRateLimit('panelAction', '203.0.113.2', now, config)).allowed).toBe(true);
    // The next window starts over.
    const later = new Date(now.getTime() + RATE_LIMITS.panelAction.windowSeconds * 1000);
    expect((await hitRateLimit('panelAction', '203.0.113.1', later, config)).allowed).toBe(true);
  });

  it('panel pages: configurable limit per IP, other IPs unaffected', async () => {
    const pageConfig = { ...config, panelPageLimit: { maxPerIp: 3, windowSeconds: 60 } };
    for (let i = 0; i < 3; i++) {
      expect((await hitPanelPageLimit('203.0.113.1', now, pageConfig)).allowed).toBe(true);
    }
    expect((await hitPanelPageLimit('203.0.113.1', now, pageConfig)).allowed).toBe(false);
    expect((await hitPanelPageLimit('203.0.113.2', now, pageConfig)).allowed).toBe(true);
    const later = new Date(now.getTime() + 60_000);
    expect((await hitPanelPageLimit('203.0.113.1', later, pageConfig)).allowed).toBe(true);
  });

  it('keeps scopes apart and never stores the IP itself', async () => {
    await hitRateLimit('publicBooking', '203.0.113.9', now, config);
    await hitRateLimit('publicPage', '203.0.113.9', now, config);
    await hitPanelPageLimit('203.0.113.9', now, {
      ...config,
      panelPageLimit: { maxPerIp: 300, windowSeconds: 300 },
    });
    const rows = await getDb().select({ key: rateLimits.key }).from(rateLimits);
    expect(rows).toHaveLength(3);
    for (const { key } of rows) expect(key).not.toContain('203.0.113.9');
  });
});
