import { describe, expect, it } from 'vitest';
import { decryptField, encryptField, keyIdOfPayload, parseKeyRing } from '@/shared/crypto';
import { getDb } from '@/shared/db/client';
import { patients } from './schema';
import { reencryptPatientFields } from './reencrypt';

const oldKey = Buffer.alloc(32, 7).toString('base64');
const newKey = Buffer.alloc(32, 8).toString('base64');
const oldRing = parseKeyRing(oldKey)!;
const ring = parseKeyRing(newKey, [oldKey])!;

async function insert(n: number, payload: (i: number) => string | null) {
  await getDb()
    .insert(patients)
    .values(
      Array.from({ length: n }, (_, i) => ({
        name: `Paciente Teste ${i}`,
        phone: `+55009000000${String(i).padStart(2, '0')}`,
        cpfEncrypted: payload(i),
      })),
    );
}

describe('reencryptPatientFields', () => {
  it('moves every CPF still on the old key to the current one, in batches, keeping the value', async () => {
    await insert(7, (i) => (i === 6 ? null : encryptField(`0000000000${i}`, oldRing)));
    await insert(1, () => encryptField('99999999999', ring));

    expect(await reencryptPatientFields(ring, getDb(), 3)).toEqual({ reencrypted: 6, current: 1 });
    const rows = await getDb().select().from(patients);
    const encrypted = rows.filter((row) => row.cpfEncrypted !== null);
    expect(encrypted).toHaveLength(7);
    for (const row of encrypted) expect(keyIdOfPayload(row.cpfEncrypted!)).toBe(ring.current.id);
    // Readable with the new key alone: the old one can leave ENCRYPTION_PREVIOUS_KEYS.
    const newOnly = parseKeyRing(newKey)!;
    const values = encrypted.map((row) => decryptField(row.cpfEncrypted!, newOnly)).sort();
    expect(values).toContain('00000000005');
    expect(values).toContain('99999999999');

    // Running it again changes nothing.
    expect(await reencryptPatientFields(ring, getDb(), 3)).toEqual({ reencrypted: 0, current: 7 });
  });

  it('stops without writing when a value uses a key that is not in the ring', async () => {
    const stranger = parseKeyRing(Buffer.alloc(32, 9).toString('base64'))!;
    await insert(1, () => encryptField('11111111111', stranger));
    await expect(reencryptPatientFields(ring)).rejects.toThrow(/Unknown encryption key/);
  });
});
