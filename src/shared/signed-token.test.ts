import { describe, expect, it } from 'vitest';
import { readToken, signToken } from './signed-token';

const secret = 'a-test-secret-'.padEnd(40, 'x');
const id = '7d5b3c2a-1f4e-4a8b-9c6d-0e1f2a3b4c5d';
const now = new Date('2026-12-07T12:00:00Z');
const expiresAt = new Date('2026-12-08T12:00:00Z');

describe('signed tokens', () => {
  it('reads back what was signed, until it expires', () => {
    const token = signToken('offer', id, expiresAt, secret);
    expect(readToken('offer', token, secret, now)).toEqual({ ok: true, id, expiresAt });
    expect(readToken('offer', token, secret, expiresAt)).toEqual({ ok: false, reason: 'expired' });
  });

  it('refuses another label, another secret, an altered token and junk', () => {
    const token = signToken('offer', id, expiresAt, secret);
    expect(readToken('appointment', token, secret, now).ok).toBe(false);
    expect(readToken('offer', token, secret.replace('a', 'b'), now).ok).toBe(false);
    const [payload, sig] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ i: id, e: 9_999_999_999 })).toString('base64url');
    expect(readToken('offer', `${forged}.${sig}`, secret, now).ok).toBe(false);
    expect(readToken('offer', `${payload}.${sig}.x`, secret, now).ok).toBe(false);
    expect(readToken('offer', 'x'.repeat(400), secret, now).ok).toBe(false);
    expect(readToken('offer', '', secret, now).ok).toBe(false);
  });

  it('refuses a short secret', () => {
    expect(() => signToken('offer', id, expiresAt, 'short')).toThrow();
  });
});
