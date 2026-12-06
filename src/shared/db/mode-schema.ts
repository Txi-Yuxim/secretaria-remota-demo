import { sql } from 'drizzle-orm';
import { boolean, check, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const DATABASE_MODES = ['demo', 'production'] as const;
export type DatabaseMode = (typeof DATABASE_MODES)[number];

/**
 * What this database is for, written once (CLAUDE.md, section 14): "demo" by the demo seed,
 * "production" by the first start with DEMO_MODE=false. One row at most. The demo reset never
 * empties this table, and nothing in the app changes a mark once it is written.
 */
export const databaseMode = pgTable(
  'database_mode',
  {
    singleton: boolean('singleton').primaryKey().default(true),
    mode: text('mode', { enum: DATABASE_MODES }).notNull(),
    markedAt: timestamp('marked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('database_mode_singleton', sql`${t.singleton}`),
    check('database_mode_value', sql`${t.mode} in ('demo', 'production')`),
  ],
);
