// Key change (docs/MIGRATION.md): moves every encrypted value still on a key listed in
// ENCRYPTION_PREVIOUS_KEYS to ENCRYPTION_KEY. Run once after deploying the new key, then
// remove the old key from ENCRYPTION_PREVIOUS_KEYS. Prints counts only, never a value.
import { reencryptPatientFields } from '@/modules/patients/reencrypt';
import { keyRingOf } from '@/modules/patients/service';
import { getConfig } from '@/shared/config/env';
import { closeDb, getDb } from '@/shared/db/client';
import { describeErrorSafely } from '@/shared/logger';

try {
  const result = await reencryptPatientFields(keyRingOf(getConfig()), getDb());
  console.log(`Recriptografados: ${result.reencrypted}. Já na chave atual: ${result.current}.`);
} catch (error) {
  console.error(`A recriptografia parou: ${describeErrorSafely(error)}. Nada do lote foi gravado.`);
  process.exitCode = 1;
} finally {
  await closeDb();
}
