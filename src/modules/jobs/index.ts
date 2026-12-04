import { notificationHandlers } from '@/modules/notifications/handlers';
import { waitlistHandlers } from '@/modules/waitlist/handlers';
import { getConfig, type AppConfig } from '@/shared/config/env';
import { getDb } from '@/shared/db/client';
import type { DbOrTx } from '@/shared/db/types';
import {
  processDueJobs,
  type JobHandlers,
  type ProcessOptions,
  type ProcessResult,
} from '@/shared/jobs/queue';
import { ensureDailyCleanup, maintenanceHandlers } from './maintenance';

/**
 * Every job type the app knows, from the modules that own them. The one place that wires them:
 * the HTTP endpoint, the panel, the demo clock and the worker all run jobs through `runDueJobs`.
 */
export function jobHandlers(config: AppConfig): JobHandlers {
  return {
    ...notificationHandlers(config),
    ...waitlistHandlers(config),
    ...maintenanceHandlers(config),
  };
}

/** Small runs for pages that process jobs while someone waits (panel, simulated outbox). */
export const INLINE_RUN = { maxJobs: 15, timeBudgetMs: 2_000 } as const;

export async function runDueJobs(
  now: Date,
  options: Pick<ProcessOptions, 'maxJobs' | 'timeBudgetMs'> & {
    config?: AppConfig;
    db?: DbOrTx;
    systemNow?: Date;
  } = {},
): Promise<ProcessResult> {
  const config = options.config ?? getConfig();
  const db = options.db ?? getDb();
  const fixedSystemNow = options.systemNow;
  const systemNow = () => fixedSystemNow ?? new Date();
  await ensureDailyCleanup(now, systemNow(), db);
  return processDueJobs(now, {
    handlers: jobHandlers(config),
    db,
    maxJobs: options.maxJobs,
    timeBudgetMs: options.timeBudgetMs,
    systemNow,
  });
}
