import { getConfig, type AppConfig } from '../config/env';
import { clientIpFrom, isAuthorizedBearer, jsonResponse } from '../http/request';
import { logger } from '../logger';
import { hitRateLimit } from '../rate-limit/policies';
import { resetDemo } from './reset';

/**
 * GET or POST /api/demo/reset: erases the demo and writes the seed again. Only with
 * DEMO_MODE=true (otherwise it does not exist: 404). Needs `Authorization: Bearer` with
 * DEMO_RESET_SECRET, or with CRON_SECRET, the only header the Vercel daily cron can send
 * (`vercel.json`). Limited per IP, and one reset a minute for everyone.
 */
export async function handleDemoReset(
  request: Request,
  config: AppConfig = getConfig(),
): Promise<Response> {
  if (!config.demoMode) return jsonResponse(404, { ok: false, error: 'not_found' });
  const systemNow = new Date();
  const limit = await hitRateLimit('demoReset', clientIpFrom(request.headers), systemNow, config);
  if (!limit.allowed) {
    return jsonResponse(
      429,
      { ok: false, error: 'rate_limited' },
      { 'Retry-After': String(limit.retryAfterSeconds) },
    );
  }
  const header = request.headers.get('authorization');
  const authorized =
    isAuthorizedBearer(header, config.demoResetSecret) ||
    isAuthorizedBearer(header, config.cronSecret);
  if (!authorized) return jsonResponse(401, { ok: false, error: 'unauthorized' });
  try {
    const result = await resetDemo(config, systemNow);
    if (!result.ok && result.reason === 'not_demo_database') {
      return jsonResponse(409, { ok: false, error: 'not_demo_database' });
    }
    if (!result.ok) {
      return jsonResponse(
        429,
        { ok: false, error: 'too_soon' },
        { 'Retry-After': String(result.retryAfterSeconds) },
      );
    }
    logger.info('demo reset');
    return jsonResponse(200, { ok: true });
  } catch (error) {
    logger.error('demo reset failed', { error });
    return jsonResponse(500, { ok: false, error: 'internal' });
  }
}
