import { and, eq, inArray, lt, or } from 'drizzle-orm';
import { sessions } from '@/modules/auth/schema';
import { clearIdleFlows } from '@/modules/chatbot/conversations';
import type { AppConfig } from '@/shared/config/env';
import type { DbOrTx } from '@/shared/db/types';
import { enqueueJob, type JobHandlers } from '@/shared/jobs/queue';
import { scheduledJobs } from '@/shared/jobs/schema';
import { longestRateLimitWindowSeconds } from '@/shared/rate-limit/policies';
import { pruneRateLimits } from '@/shared/rate-limit/rate-limit';

export const CLEANUP_JOB = 'maintenance.cleanup';

/** Done and cancelled jobs are kept this long (to look into a problem), then deleted. */
export const FINISHED_JOB_RETENTION_MS = 30 * 24 * 60 * 60_000;

/** Failed jobs are kept longer, for someone to notice and look into them, then deleted too. */
export const FAILED_JOB_RETENTION_MS = 90 * 24 * 60 * 60_000;

export type MaintenanceConfig = Pick<
  AppConfig,
  'loginLimits' | 'bookingPhoneLimit' | 'panelPageLimit'
>;

export interface CleanupResult {
  sessions: number;
  jobs: number;
}

/**
 * Deletes expired sessions, rate-limit counters whose window is over and old finished jobs
 * (done or cancelled after 30 days, failed after 90).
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
  const before = (ms: number) => new Date(systemNow.getTime() - ms);
  const jobs = await db
    .delete(scheduledJobs)
    .where(
      or(
        and(
          inArray(scheduledJobs.status, ['done', 'cancelled']),
          lt(scheduledJobs.finishedAt, before(FINISHED_JOB_RETENTION_MS)),
        ),
        and(
          eq(scheduledJobs.status, 'failed'),
          lt(scheduledJobs.finishedAt, before(FAILED_JOB_RETENTION_MS)),
        ),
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
    async [CLEANUP_JOB](_job, { tx, now, systemNow }) {
      await cleanup(systemNow, config, tx);
      // Chat flows live in business time, like the conversations.
      await clearIdleFlows(now, tx);
    },
  };
}
