import { createHash, timingSafeEqual } from 'node:crypto';
import { getConfig, type AppConfig } from '@/shared/config/env';
import { appNow } from '@/shared/demo/clock';
import { clientIpFrom, jsonResponse } from '@/shared/http/request';
import { logger } from '@/shared/logger';
import { hitRateLimit } from '@/shared/rate-limit/policies';
import { runDueJobs } from './index';

/** Constant-time comparison of a bearer token with CRON_SECRET. */
export function isAuthorizedCron(header: string | null, secret: string | undefined): boolean {
  if (!secret || !header) return false;
  const match = /^Bearer (.+)$/.exec(header.trim());
  if (!match) return false;
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(match[1]!), digest(secret));
}

/**
 * GET or POST /api/jobs/run (JOBS_DRIVER=http, the demo on a free plan): runs a short batch of
 * due jobs. Needs `Authorization: Bearer <CRON_SECRET>` (the header Vercel Cron sends). With
 * JOBS_DRIVER=worker the endpoint does not exist: the worker runs the jobs.
 */
export async function handleJobsRun(
  request: Request,
  config: AppConfig = getConfig(),
): Promise<Response> {
  if (config.jobsDriver !== 'http') {
    return jsonResponse(404, { ok: false, error: 'not_found' });
  }
  const systemNow = new Date();
  const limit = await hitRateLimit('jobsRun', clientIpFrom(request.headers), systemNow, config);
  if (!limit.allowed) {
    return jsonResponse(
      429,
      { ok: false, error: 'rate_limited' },
      { 'Retry-After': String(limit.retryAfterSeconds) },
    );
  }
  if (!isAuthorizedCron(request.headers.get('authorization'), config.cronSecret)) {
    return jsonResponse(401, { ok: false, error: 'unauthorized' });
  }
  try {
    const result = await runDueJobs(await appNow(config, undefined, systemNow), { config });
    return jsonResponse(200, { ok: true, ...result });
  } catch (error) {
    logger.error('jobs run failed', { error });
    return jsonResponse(500, { ok: false, error: 'internal' });
  }
}
