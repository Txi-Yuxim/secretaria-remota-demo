import { and, asc, eq, gt, isNotNull } from 'drizzle-orm';
import { recordAudit } from '@/modules/audit/audit';
import { decryptField, encryptField, keyIdOfPayload, type KeyRing } from '@/shared/crypto';
import { getDb } from '@/shared/db/client';
import type { DbOrTx } from '@/shared/db/types';
import { patients } from './schema';

export interface ReencryptResult {
  /** Values moved to the current key. */
  reencrypted: number;
  /** Values already on the current key. */
  current: number;
}

/**
 * Key change, step 2 (docs/MIGRATION.md): every encrypted field still on an old key
 * (ENCRYPTION_PREVIOUS_KEYS) is decrypted and encrypted again with ENCRYPTION_KEY, in small
 * batches, each row locked while it changes. Safe to run again: values on the current key are
 * left alone. Afterwards the old key can leave ENCRYPTION_PREVIOUS_KEYS. Audited as one entry,
 * with counts only.
 */
export async function reencryptPatientFields(
  ring: KeyRing,
  db: DbOrTx = getDb(),
  batchSize = 100,
): Promise<ReencryptResult> {
  const result: ReencryptResult = { reencrypted: 0, current: 0 };
  let after = '';
  for (;;) {
    const batch = await db
      .select({ id: patients.id })
      .from(patients)
      .where(
        and(
          isNotNull(patients.cpfEncrypted),
          gt(patients.id, after || '00000000-0000-0000-0000-000000000000'),
        ),
      )
      .orderBy(asc(patients.id))
      .limit(batchSize);
    if (batch.length === 0) break;
    after = batch.at(-1)!.id;
    await db.transaction(async (tx) => {
      for (const { id } of batch) {
        const [row] = await tx
          .select({ cpf: patients.cpfEncrypted })
          .from(patients)
          .where(eq(patients.id, id))
          .for('update');
        const payload = row?.cpf;
        if (!payload) continue;
        if (keyIdOfPayload(payload) === ring.current.id) {
          result.current++;
          continue;
        }
        // Throws on a value whose key is not in the ring: nothing of this batch is written.
        const cpf = decryptField(payload, ring);
        await tx
          .update(patients)
          .set({ cpfEncrypted: encryptField(cpf, ring) })
          .where(eq(patients.id, id));
        result.reencrypted++;
      }
    });
  }
  await recordAudit(
    {
      actor: { type: 'system' },
      action: 'patient.reencrypted',
      entityType: 'patient',
      metadata: { reencrypted: result.reencrypted, current: result.current },
    },
    db,
  );
  return result;
}
