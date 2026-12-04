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
