import { describe, expect, it } from 'vitest';
import {
  LINK_VALID_AFTER_END_MS,
  linkExpiryFor,
  linkStillValid,
  readAppointmentLink,
  signAppointmentLink,
  verifyAppointmentLink,
} from './tokens';

const secret = 'a'.repeat(32) + 'session-secret';
const id = '3f0c2a4e-1d2b-4c5a-9e8f-0a1b2c3d4e5f';
const now = new Date('2026-12-04T12:00:00Z');
const expires = new Date('2026-12-20T12:00:00Z');

describe('appointment link tokens', () => {
  it('round-trips the appointment id and expiry', () => {
    const token = signAppointmentLink(id, expires, secret);
    expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(verifyAppointmentLink(token, secret, now)).toEqual({
      ok: true,
      appointmentId: id,
      expiresAt: expires,
    });
  });

  it('expires at the expiry instant', () => {
    const token = signAppointmentLink(id, expires, secret);
    expect(verifyAppointmentLink(token, secret, new Date(expires.getTime() - 1)).ok).toBe(true);
    expect(verifyAppointmentLink(token, secret, expires)).toEqual({ ok: false, reason: 'expired' });
  });

  it('is valid until a week after the appointment ends', () => {
    const end = new Date('2026-12-10T13:00:00Z');
    expect(linkExpiryFor(end).getTime() - end.getTime()).toBe(LINK_VALID_AFTER_END_MS);
    expect(LINK_VALID_AFTER_END_MS).toBe(7 * 24 * 3600_000);
  });

  it('refuses a token signed with another secret', () => {
    const token = signAppointmentLink(id, expires, 'b'.repeat(40));
    expect(verifyAppointmentLink(token, secret, now)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('refuses a payload changed to point at another appointment or a later expiry', () => {
    const token = signAppointmentLink(id, expires, secret);
    const [, signature] = token.split('.');
    for (const payload of [
      { a: '00000000-0000-4000-8000-000000000000', e: expires.getTime() / 1000 },
      { a: id, e: expires.getTime() / 1000 + 365 * 86400 },
    ]) {
      const forged = `${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${signature}`;
      expect(verifyAppointmentLink(forged, secret, now)).toEqual({ ok: false, reason: 'invalid' });
    }
  });

  it.each([
    '',
    'abc',
    'a.b.c',
    'not base64!.sig',
    `${'x'.repeat(400)}.y`,
    // Signed, but the payload is not what a link holds.
  ])('refuses malformed token %#', (token) => {
    expect(verifyAppointmentLink(token, secret, now)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('expired is only reported for a genuine token (no oracle for forged ones)', () => {
    const token = signAppointmentLink(id, expires, secret);
    const tampered = `${token.slice(0, -2)}xx`;
    expect(verifyAppointmentLink(tampered, secret, new Date('2030-01-01T00:00:00Z'))).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('reads a genuine token without judging its expiry, and refuses a forged one', () => {
    const token = signAppointmentLink(id, expires, secret);
    expect(readAppointmentLink(token, secret)).toEqual({
      ok: true,
      appointmentId: id,
      signedExpiresAt: expires,
    });
    expect(readAppointmentLink(`${token.slice(0, -2)}xx`, secret)).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  describe('linkStillValid', () => {
    const signed = new Date('2026-12-17T13:00:00Z'); // a week after a 2026-12-10 13:00 end

    it('follows the current end when the appointment moved later', () => {
      const movedEnd = new Date('2027-01-20T13:00:00Z');
      const newExpiry = linkExpiryFor(movedEnd);
      expect(linkStillValid(signed, movedEnd, new Date('2027-01-05T00:00:00Z'))).toBe(true);
      expect(linkStillValid(signed, movedEnd, new Date(newExpiry.getTime() - 1))).toBe(true);
      expect(linkStillValid(signed, movedEnd, newExpiry)).toBe(false);
    });

    it('never ends before the expiry it was signed with', () => {
      const movedEarlier = new Date('2026-12-08T13:00:00Z');
      expect(linkStillValid(signed, movedEarlier, new Date(signed.getTime() - 1))).toBe(true);
      expect(linkStillValid(signed, movedEarlier, signed)).toBe(false);
    });
  });

  it('refuses to work with a short secret', () => {
    expect(() => signAppointmentLink(id, expires, 'short')).toThrow(/too short/);
  });
});
