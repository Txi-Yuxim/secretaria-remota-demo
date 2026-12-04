import { asc, eq } from 'drizzle-orm';
import { recordAudit, type AuditActor } from '@/modules/audit/audit';
import type { AppConfig } from '@/shared/config/env';
import { getDb } from '@/shared/db/client';
import type { DbOrTx } from '@/shared/db/types';
import { consents, type Consent, type ConsentSource } from './schema';

/**
 * Consent texts, versioned: a new wording gets a new version, and every acceptance stores the
 * exact text it was given (`consents.policy_text`).
 *
 * Only a fictitious demo text exists. The real one is the doctor's to approve (CLAUDE.md,
 * section 14), so outside DEMO_MODE there is no text and online booking stays closed: no real
 * patient can ever accept a placeholder.
 */
export interface ConsentText {
  purpose: 'booking';
  version: string;
  text: string;
}

export const DEMO_BOOKING_CONSENT: ConsentText = {
  purpose: 'booking',
  version: 'demo-2026-12-04',
  text:
    'Texto fictício de demonstração. Concordo que o consultório use meu nome, telefone e ' +
    'e-mail somente para marcar, confirmar, remarcar ou cancelar minhas consultas e para me ' +
    'enviar lembretes delas. Posso pedir para ver, corrigir ou apagar esses dados.',
};

/** The text a patient accepts when booking online, or null when none is approved yet. */
export function currentBookingConsent(config: Pick<AppConfig, 'demoMode'>): ConsentText | null {
  return config.demoMode ? DEMO_BOOKING_CONSENT : null;
}

export async function recordConsent(
  input: {
    patientId: string;
    consent: ConsentText;
    source: ConsentSource;
    acceptedAt: Date;
    appointmentId?: string;
    actor: AuditActor;
  },
  db: DbOrTx = getDb(),
): Promise<Consent> {
  const [row] = await db
    .insert(consents)
    .values({
      patientId: input.patientId,
      purpose: input.consent.purpose,
      policyVersion: input.consent.version,
      policyText: input.consent.text,
      acceptedAt: input.acceptedAt,
      source: input.source,
      appointmentId: input.appointmentId ?? null,
    })
    .returning();
  await recordAudit(
    {
      actor: input.actor,
      action: 'consent.recorded',
      entityType: 'patient',
      entityId: input.patientId,
      metadata: { purpose: input.consent.purpose, version: input.consent.version },
      at: input.acceptedAt,
    },
    db,
  );
  return row!;
}

/** A patient's acceptances, oldest first. */
export async function listConsents(patientId: string, db: DbOrTx = getDb()): Promise<Consent[]> {
  return db
    .select()
    .from(consents)
    .where(eq(consents.patientId, patientId))
    .orderBy(asc(consents.acceptedAt));
}
