import { INLINE_RUN, runDueJobs } from '@/modules/jobs';
import { getConfig } from '@/shared/config/env';
import { logger } from '@/shared/logger';

/**
 * With JOBS_DRIVER=http (the demo on a free plan, no worker), pages that someone is looking at
 * run a small batch of due jobs first (CLAUDE.md, section 15), so reminders and notices appear
 * without waiting for a cron. A failure here never breaks the page: the jobs stay pending.
 */
export async function runDueJobsInline(now: Date): Promise<void> {
  const config = getConfig();
  if (config.jobsDriver !== 'http') return;
  try {
    await runDueJobs(now, { ...INLINE_RUN, config });
  } catch (error) {
    logger.error('inline jobs run failed', { error });
  }
}
