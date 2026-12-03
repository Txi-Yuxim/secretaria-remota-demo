import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';

/** Random URL-safe token with 256 bits of entropy. */
export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Keyed hash, used to store lookups (IP, e-mail) without storing the value itself. */
export function hmacHex(secret: string, value: string): string {
  return createHmac('sha256', secret).update(value).digest('hex');
}

/** ENCRYPTION_KEY must be 32 random bytes encoded as base64. Returns null when invalid. */
export function decodeEncryptionKey(encoded: string): Buffer | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null;
  const key = Buffer.from(encoded, 'base64');
  return key.length === 32 ? key : null;
}

/** Short, stable id of a key: a truncated hash, which reveals nothing about the key itself. */
export function keyIdOf(key: Buffer): string {
  return createHash('sha256').update('encryption-key-id:').update(key).digest('hex').slice(0, 16);
}

/**
 * The current key encrypts; older keys only decrypt. Every payload names the key it used,
 * so ENCRYPTION_KEY can be replaced and old values still read (move the old key to
 * ENCRYPTION_PREVIOUS_KEYS, re-encrypt, then drop it).
 */
export interface KeyRing {
  current: { id: string; key: Buffer };
  byId: ReadonlyMap<string, Buffer>;
}

export function createKeyRing(current: Buffer, previous: readonly Buffer[] = []): KeyRing {
  const byId = new Map<string, Buffer>();
  for (const key of [current, ...previous]) byId.set(keyIdOf(key), key);
  return { current: { id: keyIdOf(current), key: current }, byId };
}

/** Builds the key ring from the base64 settings. Returns null if any key is invalid. */
export function parseKeyRing(current: string, previous: readonly string[] = []): KeyRing | null {
  const keys = [current, ...previous].map(decodeEncryptionKey);
  if (keys.some((key) => key === null)) return null;
  const [first, ...rest] = keys as Buffer[];
  return createKeyRing(first!, rest);
}

const VERSION = 'v2';

/** AES-256-GCM. Output: `v2.<key id>.<iv>.<tag>.<ciphertext>`, parts in base64url. */
export function encryptField(plaintext: string, ring: KeyRing): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', ring.current.key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    VERSION,
    ring.current.id,
    ...[iv, tag, ciphertext].map((b) => b.toString('base64url')),
  ].join('.');
}

/** Id of the key a payload was encrypted with, e.g. to find values still on an old key. */
export function keyIdOfPayload(payload: string): string | null {
  const [version, keyId] = payload.split('.');
  return version === VERSION && keyId ? keyId : null;
}

export function decryptField(payload: string, ring: KeyRing): string {
  const [version, keyId, iv, tag, ciphertext, ...extra] = payload.split('.');
  if (version !== VERSION || !keyId || !iv || !tag || ciphertext === undefined || extra.length) {
    throw new Error('Unsupported encrypted payload');
  }
  const key = ring.byId.get(keyId);
  if (!key) throw new Error(`Unknown encryption key id ${keyId}`);
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
