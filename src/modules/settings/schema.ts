import { jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Settings editable by the doctor, one JSON value per key (e.g. `scheduling`).
 * Each key has a Zod schema with safe defaults, so a missing row is never an error.
 */
export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  /** No foreign key: like the audit log, it must survive user deletion. */
  updatedBy: uuid('updated_by'),
});
