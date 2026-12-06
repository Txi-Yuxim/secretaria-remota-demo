// Smoke test of the CPF encryption in a Docker image (CI): this script writes a patient whose CPF
// is encrypted with key A (`insert`), the image re-encrypts it with key B (`node dist/reencrypt.mjs`
// with ENCRYPTION_KEY=B and ENCRYPTION_PREVIOUS_KEYS=A), and `check` reads it back through the
// patient service with key B only. Proves the image decrypts and encrypts with the app's format.
// Usage: node --import tsx test/smoke/cpf.ts insert|check <base64 key>  (DATABASE_URL set).
import { eq } from 'drizzle-orm';
import { createPatient, getPatient } from '@/modules/patients/service';
import { patients } from '@/modules/patients/schema';
import { keyIdOfPayload, parseKeyRing } from '@/shared/crypto';
import { closeDb, getDb } from '@/shared/db/client';
import { describeErrorSafely } from '@/shared/logger';

class SmokeError extends Error {}

/** Obviously fictitious: DDD 00 and an all-zero CPF (not a valid CPF). */
const PATIENT = { name: 'Paciente Fumaça Exemplo', phone: '+5500900009990', cpf: '00000000000' };

const [command, key] = process.argv.slice(2);
const ring = key ? parseKeyRing(key) : null;
if (!(command === 'insert' || command === 'check') || !ring) {
  console.error('Uso: node --import tsx test/smoke/cpf.ts insert|check <chave base64>');
  process.exit(2);
}
const ctx = {
  actor: { type: 'system' } as const,
  config: { demoMode: false, encryptionKey: key!, encryptionPreviousKeys: [] },
};

try {
  if (command === 'insert') {
    await createPatient({ ...PATIENT, email: null, preferredChannel: 'whatsapp' }, ctx);
    console.log('smoke cpf: patient written with key A');
  } else {
    const [row] = await getDb().select().from(patients).where(eq(patients.phone, PATIENT.phone));
    if (!row?.cpfEncrypted) throw new SmokeError('patient or CPF missing');
    if (keyIdOfPayload(row.cpfEncrypted) !== ring.current.id) {
      throw new SmokeError('the CPF is not on the new key');
    }
    const detail = await getPatient(row.id, ctx);
    if (detail?.cpfMasked !== '***.***.***-00') throw new SmokeError('the CPF did not decrypt');
    console.log('smoke cpf: ok (re-encrypted by the image to the new key, decrypts)');
  }
} catch (error) {
  // Our own messages carry no value; any other error, only its class and code (section 9).
  console.error(
    `smoke cpf: ${error instanceof SmokeError ? error.message : describeErrorSafely(error)}`,
  );
  process.exitCode = 1;
} finally {
  await closeDb();
}
