import { and, inArray, lt } from 'drizzle-orm';
import { sessions } from '@/modules/auth/schema';
import type { AppConfig } from '@/shared/config/env';
import type { DbOrTx } from '@/shared/db/types';
import { enqueueJob, type JobHandlers } from '@/shared/jobs/queue';
import { scheduledJobs } from '@/shared/jobs/schema';
import { longestRateLimitWindowSeconds } from '@/shared/rate-limit/policies';
import { pruneRateLimits } from '@/shared/rate-limit/rate-limit';

export const CLEANUP_JOB = 'maintenance.cleanup';

/** Finished jobs are kept this long (to look into a problem), then deleted. */
export const FINISHED_JOB_RETENTION_MS = 30 * 24 * 60 * 60_000;

export type MaintenanceConfig = Pick<
  AppConfig,
  'loginLimits' | 'bookingPhoneLimit' | 'panelPageLimit'
>;

export interface CleanupResult {
  sessions: number;
  jobs: number;
}

/**
 * Deletes expired sessions, rate-limit counters whose window is over and old finished jobs.
 * Uses real time: sessions and limits live in real time, even when the demo clock runs ahead.
 */
export async function cleanup(
  systemNow: Date,
  config: MaintenanceConfig,
  db: DbOrTx,
): Promise<CleanupResult> {
  const expired = await db
    .delete(sessions)
    .where(lt(sessions.expiresAt, systemNow))
    .returning({ id: sessions.id });
  await pruneRateLimits(
    new Date(systemNow.getTime() - longestRateLimitWindowSeconds(config) * 1000),
    db,
  );
  const jobs = await db
    .delete(scheduledJobs)
    .where(
      and(
        inArray(scheduledJobs.status, ['done', 'cancelled']),
        lt(scheduledJobs.finishedAt, new Date(systemNow.getTime() - FINISHED_JOB_RETENTION_MS)),
      ),
    )
    .returning({ id: scheduledJobs.id });
  return { sessions: expired.length, jobs: jobs.length };
}

/** Plans today's cleanup (once per real UTC day); cheap to call on every run. */
export async function ensureDailyCleanup(now: Date, systemNow: Date, db: DbOrTx): Promise<void> {
  await enqueueJob(
    {
      type: CLEANUP_JOB,
      payload: {},
      runAt: now < systemNow ? now : systemNow,
      idempotencyKey: `${CLEANUP_JOB}:${systemNow.toISOString().slice(0, 10)}`,
    },
    db,
  );
}

export function maintenanceHandlers(config: MaintenanceConfig): JobHandlers {
  return {
    async [CLEANUP_JOB](_job, { tx, systemNow }) {
      await cleanup(systemNow, config, tx);
    },
  };
}
