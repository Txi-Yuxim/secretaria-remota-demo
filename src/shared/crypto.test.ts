import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createKeyRing,
  decodeEncryptionKey,
  decryptField,
  encryptField,
  hmacHex,
  keyIdOf,
  keyIdOfPayload,
  parseKeyRing,
  randomToken,
} from './crypto';

describe('crypto', () => {
  const key = randomBytes(32);
  const ring = createKeyRing(key);

  it('round-trips encrypted fields and uses a fresh IV each time', () => {
    const a = encryptField('123.456.789-09', ring);
    const b = encryptField('123.456.789-09', ring);
    expect(a).not.toBe(b);
    expect(decryptField(a, ring)).toBe('123.456.789-09');
  });

  it('stores the id of the key used, not the key', () => {
    const payload = encryptField('x', ring);
    expect(keyIdOfPayload(payload)).toBe(keyIdOf(key));
    expect(payload.split('.')[1]).toMatch(/^[0-9a-f]{16}$/);
    expect(payload).not.toContain(key.toString('base64url'));
  });

  it('rejects tampered ciphertext', () => {
    const payload = encryptField('segredo', ring);
    const tampered = payload.slice(0, -2) + (payload.endsWith('A') ? 'BB' : 'AA');
    expect(() => decryptField(tampered, ring)).toThrow();
  });

  it('refuses a payload whose key is not in the ring', () => {
    const other = createKeyRing(randomBytes(32));
    expect(() => decryptField(encryptField('x', ring), other)).toThrow(/Unknown encryption key id/);
  });

  it('rotates: new values use the new key, old values still decrypt', () => {
    const oldPayload = encryptField('antigo', ring);
    const newKey = randomBytes(32);
    const rotated = createKeyRing(newKey, [key]);

    expect(decryptField(oldPayload, rotated)).toBe('antigo');
    const newPayload = encryptField('novo', rotated);
    expect(keyIdOfPayload(newPayload)).toBe(keyIdOf(newKey));
    expect(() => decryptField(newPayload, ring)).toThrow(/Unknown encryption key id/);
  });

  it('refuses a forged key id that points to another key in the ring', () => {
    const rotated = createKeyRing(randomBytes(32), [key]);
    const [v, , ...rest] = encryptField('x', rotated).split('.');
    const forged = [v, keyIdOf(key), ...rest].join('.');
    expect(() => decryptField(forged, rotated)).toThrow();
  });

  it('builds the key ring from base64 settings and rejects invalid keys', () => {
    const b64 = key.toString('base64');
    expect(parseKeyRing(b64)?.current.id).toBe(keyIdOf(key));
    expect(parseKeyRing(b64, [randomBytes(32).toString('base64')])?.byId.size).toBe(2);
    expect(parseKeyRing(b64, ['curta'])).toBeNull();
    expect(parseKeyRing('')).toBeNull();
  });

  it('accepts only 32-byte base64 keys', () => {
    expect(decodeEncryptionKey(key.toString('base64'))).toEqual(key);
    expect(decodeEncryptionKey(randomBytes(16).toString('base64'))).toBeNull();
    expect(decodeEncryptionKey('not base64!')).toBeNull();
  });

  it('produces distinct tokens and stable HMACs', () => {
    expect(randomToken()).not.toBe(randomToken());
    expect(hmacHex('k', 'v')).toBe(hmacHex('k', 'v'));
    expect(hmacHex('k', 'v')).not.toBe(hmacHex('k2', 'v'));
  });
});
