import {
  bigint,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { contactChannel, patients } from '../patients/schema';

export const messageDirection = pgEnum('message_direction', ['outbound', 'inbound']);
export const messageStatus = pgEnum('message_status', ['simulated', 'sent', 'blocked', 'failed']);
export type MessageStatus = (typeof messageStatus.enumValues)[number];

/**
 * Every message the practice sends or receives, without its text (CLAUDE.md, sections 6 and 8):
 * channel, template, delivery status. One row per idempotency key, so a message is never
 * logged (or charged) twice.
 */
export const messageLog = pgTable(
  'message_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    patientId: uuid('patient_id').references(() => patients.id, { onDelete: 'set null' }),
    channel: contactChannel('channel').notNull(),
    direction: messageDirection('direction').notNull(),
    templateKey: text('template_key').notNull(),
    status: messageStatus('status').notNull(),
    externalId: text('external_id'),
    /** Short and without personal data. */
    error: text('error'),
    idempotencyKey: text('idempotency_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex('message_log_idempotency_key_idx').on(t.idempotencyKey),
    index('message_log_patient_idx').on(t.patientId),
  ],
);

/**
 * The demo's simulated outbox (`/demo/outbox`): what the demo provider "sends" lands here, text
 * included, and nothing leaves the server. Stays empty outside DEMO_MODE (only the demo provider
 * writes to it, and that provider is refused in production).
 */
export const demoOutbox = pgTable(
  'demo_outbox',
  {
    /** Sequential, so messages written at the same simulated instant keep their order. */
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    channel: contactChannel('channel').notNull(),
    recipient: text('recipient').notNull(),
    templateKey: text('template_key').notNull(),
    body: text('body').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    /** Business time: in the demo, the simulated clock. */
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex('demo_outbox_idempotency_key_idx').on(t.idempotencyKey),
    index('demo_outbox_created_at_idx').on(t.createdAt),
  ],
);

export type DemoOutboxRow = typeof demoOutbox.$inferSelect;
