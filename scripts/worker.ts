// Background jobs worker for JOBS_DRIVER=worker (production on a VPS, docker-compose.prod.yml).
// Every minute it runs the due jobs; while a run says there is more, it goes on at once.
// The demo (JOBS_DRIVER=http) never runs this: it uses /api/jobs/run.
import { runDueJobs } from '@/modules/jobs';
import { getConfig } from '@/shared/config/env';
import { closeDb, getDb } from '@/shared/db/client';
import { appNow } from '@/shared/demo/clock';
import { logger } from '@/shared/logger';
import { installFatalErrorHandlers } from '@/shared/fatal-errors';
import { installSafeConsole } from '@/shared/safe-console';
import { runStartupChecks } from '@/shared/startup';

const INTERVAL_MS = 60_000;

// Whatever is printed (an unexpected error included) never carries personal data or a message.
installSafeConsole();
// An unhandled error is logged the same way and ends the worker with code 1 (Docker restarts it).
installFatalErrorHandlers();

const config = getConfig();
if (config.jobsDriver !== 'worker') {
  console.error('O worker só roda com JOBS_DRIVER=worker.');
  process.exit(1);
}
// Same refusals as the app: an unsafe production config never sends anything. A failed check
// ends the process with code 1, printing only the problems (never an error's message).
await runStartupChecks();

const stop = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => stop.abort());
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    stop.signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

logger.info('jobs worker started');
try {
  while (!stop.signal.aborted) {
    let more = false;
    try {
      const result = await runDueJobs(await appNow(config, getDb()), { config });
      more = result.more;
      if (result.done + result.retried + result.failed > 0) logger.info('jobs run', { ...result });
    } catch (error) {
      logger.error('jobs run failed', { error });
    }
    if (!more) await pause(INTERVAL_MS);
  }
} finally {
  await closeDb();
  logger.info('jobs worker stopped');
}
