import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decodeEncryptionKey, decryptField, encryptField, hmacHex, randomToken } from './crypto';

describe('crypto', () => {
  const key = randomBytes(32);

  it('round-trips encrypted fields and uses a fresh IV each time', () => {
    const a = encryptField('123.456.789-09', key);
    const b = encryptField('123.456.789-09', key);
    expect(a).not.toBe(b);
    expect(decryptField(a, key)).toBe('123.456.789-09');
  });

  it('rejects tampered ciphertext', () => {
    const payload = encryptField('segredo', key);
    const tampered = payload.slice(0, -2) + (payload.endsWith('A') ? 'BB' : 'AA');
    expect(() => decryptField(tampered, key)).toThrow();
  });

  it('rejects the wrong key', () => {
    expect(() => decryptField(encryptField('x', key), randomBytes(32))).toThrow();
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
