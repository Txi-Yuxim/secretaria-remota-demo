import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { auditLog } from '@/modules/audit/schema';
import { decryptField, keyIdOfPayload, parseKeyRing } from '@/shared/crypto';
import { getDb } from '@/shared/db/client';
import { patients } from './schema';
import { createPatient, getPatient, searchPatients, updatePatient } from './service';
import { validatePatientInput } from './validation';

const actor = { type: 'user' as const, userId: '00000000-0000-4000-8000-000000000001' };
const key = Buffer.alloc(32, 1).toString('base64');
const oldKey = Buffer.alloc(32, 2).toString('base64');
const prodConfig = { demoMode: false, encryptionKey: key, encryptionPreviousKeys: [oldKey] };
const demoConfig = { ...prodConfig, demoMode: true };

function valid(raw: Parameters<typeof validatePatientInput>[0], demoMode: boolean) {
  const result = validatePatientInput(raw, { demoMode });
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.value;
}

async function actions() {
  const rows = await getDb().select().from(auditLog).orderBy(auditLog.id);
  return rows.map((r) => r.action);
}

describe('patient CPF (production mode)', () => {
  it('stores the CPF only encrypted, in the v2 format tagged with the current key id', async () => {
    const input = valid({ name: 'Ana', phone: '(11) 91234-5678', cpf: '123.456.789-09' }, false);
    const created = await createPatient(input, { actor, config: prodConfig });

    const [row] = await getDb().select().from(patients).where(eq(patients.id, created.id));
    const ring = parseKeyRing(key, [oldKey])!;
    expect(row!.cpfEncrypted).toMatch(/^v2\./);
    expect(row!.cpfEncrypted).not.toContain('12345678909');
    expect(keyIdOfPayload(row!.cpfEncrypted!)).toBe(ring.current.id);
    expect(decryptField(row!.cpfEncrypted!, ring)).toBe('12345678909');

    const detail = await getPatient(created.id, { actor, config: prodConfig });
    expect(detail).toMatchObject({ hasCpf: true, cpfMasked: '***.***.***-09' });
    expect(JSON.stringify(detail)).not.toContain('12345678909');
  });

  it('still reads a CPF encrypted with a previous key after the key changes', async () => {
    const input = valid({ name: 'Ana', phone: '(11) 91234-5678', cpf: '123.456.789-09' }, false);
    const before = { ...prodConfig, encryptionKey: oldKey, encryptionPreviousKeys: [] };
    const created = await createPatient(input, { actor, config: before });
    await expect(getPatient(created.id, { actor, config: prodConfig })).resolves.toMatchObject({
      cpfMasked: '***.***.***-09',
    });
  });

  it('keeps the CPF when the edit form leaves it blank, removes it on request', async () => {
    const input = valid({ name: 'Ana', phone: '(11) 91234-5678', cpf: '123.456.789-09' }, false);
    const created = await createPatient(input, { actor, config: prodConfig });
    const ctx = { actor, config: prodConfig };

    await updatePatient(created.id, { ...input, name: 'Ana Maria', cpf: null, keepCpf: true }, ctx);
    expect((await getPatient(created.id, ctx))!.hasCpf).toBe(true);

    await updatePatient(created.id, { ...input, cpf: null, keepCpf: false }, ctx);
    expect((await getPatient(created.id, ctx))!.hasCpf).toBe(false);
  });
});

describe('patient CPF (demo mode)', () => {
  it('never stores a CPF, even if one slips past validation', async () => {
    const input = {
      ...valid({ name: 'Ana', phone: '+55 00 90000-0001' }, true),
      cpf: '12345678909',
    };
    await expect(createPatient(input, { actor, config: demoConfig })).rejects.toThrow(/DEMO_MODE/);
    expect(await getDb().select().from(patients)).toEqual([]);
  });
});

describe('patient audit', () => {
  it('audits creation, update, read and search, with no personal data in the log', async () => {
    const ctx = { actor, config: demoConfig };
    const input = valid(
      { name: 'Bruno Exemplo', phone: '+55 00 90000-0002', email: 'bruno@example.com' },
      true,
    );
    const created = await createPatient(input, ctx);
    await updatePatient(created.id, { ...input, email: null, keepCpf: true }, ctx);
    await updatePatient(created.id, { ...input, email: null, keepCpf: true }, ctx); // no change
    await getPatient(created.id, ctx);
    const found = await searchPatients('bruno', ctx);

    expect(found.map((p) => p.id)).toEqual([created.id]);
    expect(await actions()).toEqual([
      'patient.created',
      'patient.updated',
      'patient.read',
      'patient.list',
    ]);
    const rows = await getDb().select().from(auditLog);
    expect(rows.find((r) => r.action === 'patient.updated')!.metadata).toEqual({ fields: 'email' });
    expect(JSON.stringify(rows)).not.toMatch(/Bruno|bruno@|\+5500/);
  });

  it('searches by phone digits and escapes LIKE wildcards', async () => {
    const ctx = { actor, config: demoConfig };
    await createPatient(valid({ name: 'Carla', phone: '+55 00 90000-0003' }, true), ctx);
    expect(await searchPatients('0000-0003', ctx)).toHaveLength(1);
    expect(await searchPatients('%', ctx)).toHaveLength(0);
  });
});
