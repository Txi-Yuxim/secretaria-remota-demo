import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/**
 * Secure link of one appointment: lets whoever holds it confirm, reschedule or cancel it
 * without logging in (CLAUDE.md, section 7). Stateless: `<payload>.<signature>`, both base64url.
 * The payload holds only the appointment id and an expiry; the signature is an HMAC-SHA256 with
 * SESSION_SECRET under its own label, so it can never be confused with another use of that key.
 * Changing SESSION_SECRET invalidates every link.
 *
 * The expiry signed in the token is a floor, not the whole rule: a link stays valid until a week
 * after the appointment's *current* end (`linkStillValid`), so a link issued before the team moved
 * the appointment to a later date keeps working until the new date.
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

export type LinkReading =
  { ok: true; appointmentId: string; signedExpiresAt: Date } | { ok: false; reason: 'invalid' };

/**
 * Checks the signature (constant time) and the payload, but not the expiry: the caller decides
 * it from the appointment's current end (`linkStillValid`). Never throws on a bad token.
 */
export function readAppointmentLink(token: string, secret: string): LinkReading {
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

  try {
    const result = payloadSchema.safeParse(
      JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')),
    );
    if (!result.success) return { ok: false, reason: 'invalid' };
    return {
      ok: true,
      appointmentId: result.data.a,
      signedExpiresAt: new Date(result.data.e * 1000),
    };
  } catch {
    return { ok: false, reason: 'invalid' };
  }
}

/**
 * Whether a genuine link still works: until a week after the appointment's current end, and
 * never before the expiry it was signed with.
 */
export function linkStillValid(signedExpiresAt: Date, currentEndsAt: Date, now: Date): boolean {
  const currentExpiry = linkExpiryFor(currentEndsAt);
  const expiresAt = currentExpiry > signedExpiresAt ? currentExpiry : signedExpiresAt;
  return now < expiresAt;
}

/**
 * Signature first (constant time), then the expiry signed in the token alone. For a check
 * that follows a rescheduled appointment, use `readAppointmentLink` + `linkStillValid`.
 */
export function verifyAppointmentLink(token: string, secret: string, now: Date): LinkVerification {
  const read = readAppointmentLink(token, secret);
  if (!read.ok) return read;
  if (now >= read.signedExpiresAt) return { ok: false, reason: 'expired' };
  return { ok: true, appointmentId: read.appointmentId, expiresAt: read.signedExpiresAt };
}

/** Path of an appointment's page for a token. */
export function appointmentLinkPath(token: string): string {
  return `/consulta/${token}`;
}

/**
 * The patient's full link to an appointment, as messages and the panel show it. Signed now, valid
 * until a week after the appointment's end (and later if the appointment moves later).
 */
export function patientLinkUrl(
  appointment: { id: string; endsAt: Date },
  config: { sessionSecret: string; appBaseUrl: string },
): string {
  const token = signAppointmentLink(
    appointment.id,
    linkExpiryFor(appointment.endsAt),
    config.sessionSecret,
  );
  return new URL(appointmentLinkPath(token), config.appBaseUrl).toString();
}
