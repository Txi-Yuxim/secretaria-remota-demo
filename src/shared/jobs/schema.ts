import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const jobStatus = pgEnum('job_status', ['pending', 'done', 'failed', 'cancelled']);
export type JobStatus = (typeof jobStatus.enumValues)[number];

/**
 * Work to do at a given time (CLAUDE.md, section 4): reminders, notices, waiting-list offers,
 * cleanup. No Redis, no external queue. `processDueJobs` takes due rows with
 * `FOR UPDATE SKIP LOCKED`, one transaction per job, so a crash leaves the job pending.
 *
 * Jobs that must not be lost are written in the same transaction as the change that causes
 * them (outbox, CLAUDE.md section 5). `payload` carries ids only, never personal data.
 */
export const scheduledJobs = pgTable(
  'scheduled_jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, string | number | boolean | null>>().notNull(),
    /** Business time (in the demo, the simulated clock) when the job becomes due. */
    runAt: timestamp('run_at', { withTimezone: true }).notNull(),
    status: jobStatus('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    /** Same key twice = same job: the second enqueue changes nothing. */
    idempotencyKey: text('idempotency_key').notNull(),
    /** What the job is about (e.g. `appointment:<id>`), to cancel its pending jobs together. */
    subject: text('subject'),
    /**
     * Last failure: the error's class and code only (e.g. `DrizzleQueryError (23505)`), never its
     * message or the query's parameters. Failed jobs are deleted after FAILED_JOB_RETENTION_MS.
     */
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('scheduled_jobs_idempotency_key_idx').on(t.idempotencyKey),
    index('scheduled_jobs_due_idx')
      .on(t.runAt)
      .where(sql`${t.status} = 'pending'`),
    index('scheduled_jobs_subject_idx')
      .on(t.subject)
      .where(sql`${t.status} = 'pending'`),
    check('scheduled_jobs_attempts_check', sql`${t.attempts} >= 0 AND ${t.maxAttempts} >= 1`),
  ],
);

export type ScheduledJob = typeof scheduledJobs.$inferSelect;
