import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import type { DbOrTx } from '../db/types';
import { logger, redact } from '../logger';
import { scheduledJobs, type ScheduledJob } from './schema';

/**
 * The job queue (CLAUDE.md, sections 4 and 5). Producers call `enqueueJob` inside the
 * transaction that causes the job (outbox); `processDueJobs(now)` runs what is due.
 */

export type JobPayload = Record<string, string | number | boolean | null>;

export interface JobSpec {
  type: string;
  payload: JobPayload;
  runAt: Date;
  idempotencyKey: string;
  subject?: string;
  maxAttempts?: number;
}

/**
 * Adds a job, once per idempotency key: enqueuing the same key again changes nothing.
 * A job that was cancelled comes back to life with the new time (e.g. an appointment moved
 * away and then back to the same time), because its key is the same.
 * Pass the caller's transaction, so the job only exists if the change that causes it commits.
 */
export async function enqueueJob(job: JobSpec, db: DbOrTx): Promise<void> {
  await db
    .insert(scheduledJobs)
    .values({
      type: job.type,
      payload: job.payload,
      runAt: job.runAt,
      idempotencyKey: job.idempotencyKey,
      subject: job.subject ?? null,
      maxAttempts: job.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
    })
    .onConflictDoUpdate({
      target: scheduledJobs.idempotencyKey,
      set: {
        status: 'pending',
        runAt: job.runAt,
        payload: job.payload,
        attempts: 0,
        lastError: null,
        finishedAt: null,
        updatedAt: sql`now()`,
      },
      setWhere: sql`${scheduledJobs.status} = 'cancelled'`,
    });
}

/** Cancels the pending jobs of a subject (optionally only some types). Returns how many. */
export async function cancelPendingJobs(
  subject: string,
  db: DbOrTx,
  options: { types?: readonly string[] } = {},
): Promise<number> {
  const conditions = [eq(scheduledJobs.subject, subject), eq(scheduledJobs.status, 'pending')];
  if (options.types) conditions.push(inArray(scheduledJobs.type, [...options.types]));
  const rows = await db
    .update(scheduledJobs)
    .set({ status: 'cancelled', finishedAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(...conditions))
    .returning({ id: scheduledJobs.id });
  return rows.length;
}

// --- Running -----------------------------------------------------------------------------

export interface JobContext {
  /** The job's own transaction (a savepoint): what the handler writes commits with "done". */
  tx: DbOrTx;
  /** Business time: in the demo, the simulated clock. */
  now: Date;
  /** Real time, for things that live in real time (sessions, rate-limit windows). */
  systemNow: Date;
}

/** Throw to fail the attempt (it is retried later, up to the job's maximum). */
export type JobHandler = (job: ScheduledJob, ctx: JobContext) => Promise<void>;

export type JobHandlers = Readonly<Record<string, JobHandler>>;

export const DEFAULT_MAX_ATTEMPTS = 5;

/**
 * Per call, small on purpose: free serverless plans cut a function after a few seconds
 * (CLAUDE.md, section 15). What is left runs on the next call.
 */
export const DEFAULT_MAX_JOBS = 50;
export const DEFAULT_TIME_BUDGET_MS = 5_000;

/** Wait before the next attempt: 1 min, 2, 4, … up to 1 h (business time). */
export function retryDelayMs(attempts: number): number {
  return Math.min(60_000 * 2 ** Math.max(0, attempts - 1), 60 * 60_000);
}

export interface ProcessOptions {
  handlers: JobHandlers;
  db?: DbOrTx;
  maxJobs?: number;
  timeBudgetMs?: number;
  /** Real clock; injected by tests. */
  systemNow?: () => Date;
  /** Elapsed-time source for the budget; injected by tests. */
  elapsedMs?: () => number;
}

export interface ProcessResult {
  done: number;
  retried: number;
  failed: number;
  /** Stopped by the job or time limit: there may be more due jobs. */
  more: boolean;
}

class UnknownJobTypeError extends Error {
  constructor(type: string) {
    super(`No handler for job type "${type}"`);
    this.name = 'UnknownJobTypeError';
  }
}

function describeError(error: unknown): string {
  const safe = redact(error) as { name?: unknown; message?: unknown } | string;
  const text =
    typeof safe === 'object' && safe !== null && 'message' in safe
      ? `${String(safe.name)}: ${String(safe.message)}`
      : String(safe);
  return text.slice(0, 500);
}

type Outcome = 'done' | 'retried' | 'failed' | 'empty';

/**
 * Takes the oldest due job nobody else holds (`FOR UPDATE SKIP LOCKED`), runs its handler in a
 * savepoint and records the outcome, all in one transaction: two workers never run the same job,
 * and a crash in the middle leaves it pending.
 */
async function runOne(
  now: Date,
  options: Pick<ProcessOptions, 'handlers'> & { db: DbOrTx; systemNow: () => Date },
): Promise<Outcome> {
  return options.db.transaction(async (tx) => {
    const [job] = await tx
      .select()
      .from(scheduledJobs)
      .where(and(eq(scheduledJobs.status, 'pending'), lte(scheduledJobs.runAt, now)))
      .orderBy(asc(scheduledJobs.runAt), asc(scheduledJobs.createdAt))
      .limit(1)
      .for('update', { skipLocked: true });
    if (!job) return 'empty';

    const systemNow = options.systemNow();
    const attempts = job.attempts + 1;
    try {
      const handler = options.handlers[job.type];
      if (!handler) throw new UnknownJobTypeError(job.type);
      await tx.transaction((savepoint) => handler(job, { tx: savepoint, now, systemNow }));
      await tx
        .update(scheduledJobs)
        .set({
          status: 'done',
          attempts,
          lastError: null,
          finishedAt: systemNow,
          updatedAt: systemNow,
        })
        .where(eq(scheduledJobs.id, job.id));
      return 'done';
    } catch (error) {
      const final = attempts >= job.maxAttempts;
      const lastError = describeError(error);
      await tx
        .update(scheduledJobs)
        .set({
          status: final ? 'failed' : 'pending',
          attempts,
          lastError,
          runAt: final ? job.runAt : new Date(now.getTime() + retryDelayMs(attempts)),
          finishedAt: final ? systemNow : null,
          updatedAt: systemNow,
        })
        .where(eq(scheduledJobs.id, job.id));
      logger.error('job failed', { jobId: job.id, type: job.type, attempts, final, lastError });
      return final ? 'failed' : 'retried';
    }
  });
}

/**
 * Runs the jobs due at `now`, oldest first, one transaction each, until none is left or the
 * job or time limit is reached. Safe to call from several places at once.
 */
export async function processDueJobs(now: Date, options: ProcessOptions): Promise<ProcessResult> {
  const maxJobs = options.maxJobs ?? DEFAULT_MAX_JOBS;
  const budget = options.timeBudgetMs ?? DEFAULT_TIME_BUDGET_MS;
  const started = performance.now();
  const elapsed = options.elapsedMs ?? (() => performance.now() - started);
  const resolved = {
    handlers: options.handlers,
    db: options.db ?? getDb(),
    systemNow: options.systemNow ?? (() => new Date()),
  };
  const result: ProcessResult = { done: 0, retried: 0, failed: 0, more: false };

  for (let count = 0; ; count++) {
    if (count >= maxJobs || elapsed() >= budget) {
      result.more = true;
      return result;
    }
    const outcome = await runOne(now, resolved);
    if (outcome === 'empty') return result;
    result[outcome]++;
  }
}

/** Jobs of one subject, for screens and tests. */
export async function listJobs(subject: string, db: DbOrTx = getDb()): Promise<ScheduledJob[]> {
  return db
    .select()
    .from(scheduledJobs)
    .where(eq(scheduledJobs.subject, subject))
    .orderBy(asc(scheduledJobs.runAt));
}
