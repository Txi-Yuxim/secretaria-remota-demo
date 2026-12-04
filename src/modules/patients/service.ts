import { and, asc, eq, ilike, or, sql } from 'drizzle-orm';
import { recordAudit, type AuditActor } from '@/modules/audit/audit';
import type { AppConfig } from '@/shared/config/env';
import { decryptField, encryptField, parseKeyRing, type KeyRing } from '@/shared/crypto';
import { getDb } from '@/shared/db/client';
import type { DbOrTx } from '@/shared/db/types';
import { patients, type Patient } from './schema';
import type { PatientInput } from './validation';

/**
 * Patient data is health-related personal data: every read and change is audited
 * (CLAUDE.md, section 9). Audit metadata carries ids and field names, never the values.
 */

export type PatientConfig = Pick<
  AppConfig,
  'demoMode' | 'encryptionKey' | 'encryptionPreviousKeys'
>;

export interface PatientContext {
  actor: AuditActor;
  config: PatientConfig;
}

/** What screens get: never the encrypted CPF, only whether there is one and its last digits. */
export interface PatientView {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  preferredChannel: Patient['preferredChannel'];
  hasCpf: boolean;
  createdAt: Date;
}

export interface PatientDetail extends PatientView {
  /** `***.***.***-25`, or null. */
  cpfMasked: string | null;
}

export function keyRingOf(config: PatientConfig): KeyRing {
  const ring = parseKeyRing(config.encryptionKey, config.encryptionPreviousKeys);
  if (!ring) throw new Error('ENCRYPTION_KEY is not a valid key');
  return ring;
}

/** v2 payload tagged with the key id, so the key can be rotated later. */
function encryptCpf(cpf: string | null, config: PatientConfig): string | null {
  if (cpf === null) return null;
  if (config.demoMode) throw new Error('CPF is never stored in DEMO_MODE');
  return encryptField(cpf, keyRingOf(config));
}

function toView(row: Patient): PatientView {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    preferredChannel: row.preferredChannel,
    hasCpf: row.cpfEncrypted !== null,
    createdAt: row.createdAt,
  };
}

export class PatientNotFoundError extends Error {
  constructor() {
    super('Patient not found');
    this.name = 'PatientNotFoundError';
  }
}

export async function createPatient(
  input: PatientInput,
  ctx: PatientContext & { via?: string },
  db: DbOrTx = getDb(),
): Promise<PatientView> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(patients)
      .values({
        name: input.name,
        phone: input.phone,
        email: input.email,
        cpfEncrypted: encryptCpf(input.cpf, ctx.config),
        preferredChannel: input.preferredChannel,
      })
      .returning();
    if (!row) throw new Error('Patient insert returned nothing');
    await recordAudit(
      {
        actor: ctx.actor,
        action: 'patient.created',
        entityType: 'patient',
        entityId: row.id,
        metadata: { via: ctx.via ?? 'panel' },
      },
      tx,
    );
    return toView(row);
  });
}

/** `keepCpf`: a blank CPF field on the edit form keeps the stored one. */
export async function updatePatient(
  id: string,
  input: PatientInput & { keepCpf: boolean },
  ctx: PatientContext,
  db: DbOrTx = getDb(),
): Promise<PatientView> {
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(patients).where(eq(patients.id, id)).for('update');
    if (!current) throw new PatientNotFoundError();

    const changes: Partial<typeof patients.$inferInsert> = {};
    if (input.name !== current.name) changes.name = input.name;
    if (input.phone !== current.phone) changes.phone = input.phone;
    if (input.email !== current.email) changes.email = input.email;
    if (input.preferredChannel !== current.preferredChannel) {
      changes.preferredChannel = input.preferredChannel;
    }
    if (input.cpf !== null) changes.cpfEncrypted = encryptCpf(input.cpf, ctx.config);
    else if (!input.keepCpf && current.cpfEncrypted !== null) changes.cpfEncrypted = null;

    const fields = Object.keys(changes);
    if (fields.length === 0) return toView(current);

    const [row] = await tx
      .update(patients)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(patients.id, id))
      .returning();
    await recordAudit(
      {
        actor: ctx.actor,
        action: 'patient.updated',
        entityType: 'patient',
        entityId: id,
        metadata: { fields: fields.sort().join(',') },
      },
      tx,
    );
    return toView(row!);
  });
}

/** Full record for the patient screen. Audited as a read. */
export async function getPatient(
  id: string,
  ctx: PatientContext,
  db: DbOrTx = getDb(),
): Promise<PatientDetail | null> {
  const [row] = await db.select().from(patients).where(eq(patients.id, id));
  if (!row) return null;
  await recordAudit(
    { actor: ctx.actor, action: 'patient.read', entityType: 'patient', entityId: id },
    db,
  );
  let cpfMasked: string | null = null;
  if (row.cpfEncrypted) {
    const cpf = decryptField(row.cpfEncrypted, keyRingOf(ctx.config));
    cpfMasked = `***.***.***-${cpf.slice(-2)}`;
  }
  return { ...toView(row), cpfMasked };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export const PATIENT_SEARCH_LIMIT = 30;

/** Search by name or phone digits. Audited as a list read (no search text in the log). */
export async function searchPatients(
  query: string,
  ctx: Pick<PatientContext, 'actor'>,
  db: DbOrTx = getDb(),
): Promise<PatientView[]> {
  const text = query.trim().slice(0, 100);
  const digits = text.replace(/\D/g, '');
  const conditions = [];
  if (text) conditions.push(ilike(patients.name, `%${escapeLike(text)}%`));
  if (digits.length >= 4) conditions.push(ilike(patients.phone, `%${digits}%`));

  const rows = await db
    .select()
    .from(patients)
    .where(conditions.length > 0 ? or(...conditions) : undefined)
    .orderBy(asc(patients.name))
    .limit(PATIENT_SEARCH_LIMIT);
  await recordAudit(
    {
      actor: ctx.actor,
      action: 'patient.list',
      entityType: 'patient',
      metadata: { results: rows.length, filtered: text.length > 0 },
    },
    db,
  );
  return rows.map(toView);
}

/**
 * Internal lookup for the CSV import: same phone and same name (ignoring case and extra
 * spaces). Phone alone is not enough: families often share one number. The caller audits.
 */
export async function findPatientByPhoneAndName(
  phone: string,
  name: string,
  db: DbOrTx = getDb(),
): Promise<Patient | null> {
  const normalized = name.trim().replace(/\s+/g, ' ').toLowerCase();
  const [row] = await db
    .select()
    .from(patients)
    .where(and(eq(patients.phone, phone), sql`lower(${patients.name}) = ${normalized}`))
    .orderBy(asc(patients.createdAt))
    .limit(1);
  return row ?? null;
}
