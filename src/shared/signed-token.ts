import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/**
 * Stateless signed link token: `<payload>.<signature>`, both base64url. The payload holds a
 * record id and an expiry; the signature is an HMAC-SHA256 under a label of its own, so a token
 * made for one use (e.g. a waiting-list offer) is never accepted for another.
 */

const payloadSchema = z.object({ i: z.uuid(), e: z.number().int().positive() });
const PART = /^[A-Za-z0-9_-]+$/;

export const SIGNED_TOKEN_MAX_LENGTH = 300;

function sign(label: string, payload: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(`${label}:`).update(payload).digest();
}

function requireSecret(secret: string): void {
  if (secret.length < 32) throw new Error('The signing secret is too short');
}

export function signToken(label: string, id: string, expiresAt: Date, secret: string): string {
  requireSecret(secret);
  const payload = Buffer.from(
    JSON.stringify({ i: id, e: Math.floor(expiresAt.getTime() / 1000) }),
  ).toString('base64url');
  return `${payload}.${sign(label, payload, secret).toString('base64url')}`;
}

export type TokenReading =
  { ok: true; id: string; expiresAt: Date } | { ok: false; reason: 'invalid' | 'expired' };

/** Signature first (constant time), then the expiry. Never throws on a bad token. */
export function readToken(label: string, token: string, secret: string, now: Date): TokenReading {
  requireSecret(secret);
  if (typeof token !== 'string' || token.length > SIGNED_TOKEN_MAX_LENGTH) {
    return { ok: false, reason: 'invalid' };
  }
  const [payload, sig, extra] = token.split('.');
  if (!payload || !sig || extra !== undefined || !PART.test(payload) || !PART.test(sig)) {
    return { ok: false, reason: 'invalid' };
  }
  const expected = sign(label, payload, secret);
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, reason: 'invalid' };
  }
  try {
    const parsed = payloadSchema.safeParse(
      JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')),
    );
    if (!parsed.success) return { ok: false, reason: 'invalid' };
    const expiresAt = new Date(parsed.data.e * 1000);
    if (now >= expiresAt) return { ok: false, reason: 'expired' };
    return { ok: true, id: parsed.data.i, expiresAt };
  } catch {
    return { ok: false, reason: 'invalid' };
  }
}
