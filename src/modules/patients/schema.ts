import { index, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const contactChannel = pgEnum('contact_channel', ['whatsapp', 'email']);
export type ContactChannel = (typeof contactChannel.enumValues)[number];

/**
 * Minimum registration data only (CLAUDE.md rule 1): no clinical field, no "reason" field.
 * Phone in E.164. CPF only outside DEMO_MODE, encrypted (`v2.<key id>....`, see shared/crypto).
 */
export const patients = pgTable(
  'patients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    phone: text('phone').notNull(),
    email: text('email'),
    cpfEncrypted: text('cpf_encrypted'),
    preferredChannel: contactChannel('preferred_channel').notNull().default('whatsapp'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('patients_phone_idx').on(t.phone)],
);

export type Patient = typeof patients.$inferSelect;

export const consentSource = pgEnum('consent_source', ['public', 'panel']);
export type ConsentSource = (typeof consentSource.enumValues)[number];

/**
 * Proof of consent (LGPD): who accepted which text, in which version, when and where.
 * The accepted text is stored as it was, so a later change of wording never rewrites the past.
 * No IP or device data: only what proves the acceptance. Never deleted along with a patient by
 * accident (`restrict`): erasing a patient is a deliberate admin step (CLAUDE.md, section 9).
 */
export const consents = pgTable(
  'consents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id, { onDelete: 'restrict' }),
    /** What the data is used for, e.g. `booking`. */
    purpose: text('purpose').notNull(),
    policyVersion: text('policy_version').notNull(),
    policyText: text('policy_text').notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }).notNull(),
    source: consentSource('source').notNull(),
    /** The booking that came with this acceptance, when there is one. No foreign key: kept apart. */
    appointmentId: uuid('appointment_id'),
  },
  (t) => [index('consents_patient_idx').on(t.patientId)],
);

export type Consent = typeof consents.$inferSelect;
