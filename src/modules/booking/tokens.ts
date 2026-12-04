import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/**
 * Secure link of one appointment: lets whoever holds it confirm, reschedule or cancel it
 * without logging in (CLAUDE.md, section 7). Stateless: `<payload>.<signature>`, both base64url.
 * The payload holds only the appointment id and an expiry; the signature is an HMAC-SHA256 with
 * SESSION_SECRET under its own label, so it can never be confused with another use of that key.
 * Changing SESSION_SECRET invalidates every link.
 */

const LABEL = 'appointment-link:v1:';

/** A link keeps working for a week after the appointment ends, then expires. */
export const LINK_VALID_AFTER_END_MS = 7 * 24 * 60 * 60 * 1000;

export function linkExpiryFor(endsAt: Date): Date {
  return new Date(endsAt.getTime() + LINK_VALID_AFTER_END_MS);
}

const payloadSchema = z.object({ a: z.uuid(), e: z.number().int().positive() });

function signature(payload: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(LABEL).update(payload).digest();
}

function requireSecret(secret: string): void {
  // Startup refuses short secrets; this guards tests and scripts that skip startup.
  if (secret.length < 32) throw new Error('SESSION_SECRET is too short to sign links');
}

export function signAppointmentLink(
  appointmentId: string,
  expiresAt: Date,
  secret: string,
): string {
  requireSecret(secret);
  const payload = Buffer.from(
    JSON.stringify({ a: appointmentId, e: Math.floor(expiresAt.getTime() / 1000) }),
  ).toString('base64url');
  return `${payload}.${signature(payload, secret).toString('base64url')}`;
}

export type LinkVerification =
  | { ok: true; appointmentId: string; expiresAt: Date }
  | { ok: false; reason: 'invalid' | 'expired' };

/** Checks the signature first (constant time), then the expiry. Never throws. */
export function verifyAppointmentLink(token: string, secret: string, now: Date): LinkVerification {
  requireSecret(secret);
  if (typeof token !== 'string' || token.length > 300) return { ok: false, reason: 'invalid' };
  const parts = token.split('.');
  if (parts.length !== 2) return { ok: false, reason: 'invalid' };
  const [payload, sig] = parts as [string, string];
  if (!/^[A-Za-z0-9_-]+$/.test(payload) || !/^[A-Za-z0-9_-]+$/.test(sig)) {
    return { ok: false, reason: 'invalid' };
  }
  const expected = signature(payload, secret);
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, reason: 'invalid' };
  }

  let parsed: z.infer<typeof payloadSchema>;
  try {
    const result = payloadSchema.safeParse(
      JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')),
    );
    if (!result.success) return { ok: false, reason: 'invalid' };
    parsed = result.data;
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  const expiresAt = new Date(parsed.e * 1000);
  if (now >= expiresAt) return { ok: false, reason: 'expired' };
  return { ok: true, appointmentId: parsed.a, expiresAt };
}
