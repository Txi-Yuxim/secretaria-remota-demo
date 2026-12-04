import { count, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createUser } from '@/modules/auth/service';
import { sessions } from '@/modules/auth/schema';
import { parseConfig, type AppConfig } from '@/shared/config/env';
import { getDb } from '@/shared/db/client';
import { enqueueJob } from '@/shared/jobs/queue';
import { scheduledJobs } from '@/shared/jobs/schema';
import { rateLimits } from '@/shared/rate-limit/schema';
import { GET as jobsGet, POST as jobsPost } from '@/app/api/jobs/run/route';
import { handleJobsRun, isAuthorizedCron } from './http';
import { CLEANUP_JOB, cleanup, FAILED_JOB_RETENTION_MS } from './maintenance';
import { runDueJobs } from './index';

const real = new Date('2026-12-07T12:00:00Z');
const hours = (n: number) => new Date(real.getTime() + n * 60 * 60_000);
const CRON_SECRET = 'cron-secret-for-tests-'.padEnd(40, 'z');

function configWith(env: Record<string, string>): AppConfig {
  return parseConfig({ ...process.env, ...env });
}

let ip = 0;
function request(headers: Record<string, string> = {}, method = 'GET'): Request {
  ip++;
  return new Request('http://localhost:3100/api/jobs/run', {
    method,
    headers: { 'x-forwarded-for': `198.51.100.${ip}`, ...headers },
  });
}

describe('cleanup job', () => {
  it('deletes expired sessions and closed rate-limit windows, keeping current ones', async () => {
    const user = await createUser({
      email: 'limpeza@example.com',
      name: 'Usuária Exemplo',
      role: 'staff',
      password: 'uma-senha-de-teste-longa',
    });
    await getDb()
      .insert(sessions)
      .values([
        { id: 'expired', userId: user.id, expiresAt: hours(-1) },
        { id: 'valid', userId: user.id, expiresAt: hours(5) },
      ]);
    const config = configWith({});
    const longest = 24 * 60 * 60_000; // default per-phone booking window
    await getDb()
      .insert(rateLimits)
      .values([
        { key: 'old', windowStart: new Date(real.getTime() - longest - 60_000), count: 3 },
        { key: 'current', windowStart: hours(-1), count: 3 },
      ]);
    await enqueueJob(
      { type: 'x', payload: {}, runAt: hours(-24 * 40), idempotencyKey: 'old-done' },
      getDb(),
    );
    await getDb()
      .update(scheduledJobs)
      .set({ status: 'done', finishedAt: hours(-24 * 31) })
      .where(eq(scheduledJobs.idempotencyKey, 'old-done'));

    expect(await cleanup(real, config, getDb())).toEqual({ sessions: 1, jobs: 1 });
    expect((await getDb().select().from(sessions)).map((s) => s.id)).toEqual(['valid']);
    expect((await getDb().select().from(rateLimits)).map((r) => r.key)).toEqual(['current']);
  });

  it('deletes failed jobs once they are older than the retention for failures', async () => {
    const day = 24 * 60 * 60_000;
    for (const [key, age] of [
      ['failed-old', FAILED_JOB_RETENTION_MS + day],
      ['failed-recent', FAILED_JOB_RETENTION_MS - day],
    ] as const) {
      await enqueueJob(
        { type: 'x', payload: {}, runAt: new Date(real.getTime() - age), idempotencyKey: key },
        getDb(),
      );
      await getDb()
        .update(scheduledJobs)
        .set({ status: 'failed', finishedAt: new Date(real.getTime() - age) })
        .where(eq(scheduledJobs.idempotencyKey, key));
    }
    expect(FAILED_JOB_RETENTION_MS).toBe(90 * day);
    expect(await cleanup(real, configWith({}), getDb())).toMatchObject({ jobs: 1 });
    const left = await getDb().select({ key: scheduledJobs.idempotencyKey }).from(scheduledJobs);
    expect(left.map((j) => j.key)).toEqual(['failed-recent']);
  });

  it('is planned once a day by every run, in real time even when the demo clock is ahead', async () => {
    const user = await createUser({
      email: 'limpeza2@example.com',
      name: 'Usuária Exemplo',
      role: 'staff',
      password: 'uma-senha-de-teste-longa',
    });
    // Still valid in real time, already "expired" for a clock 3 days ahead.
    await getDb()
      .insert(sessions)
      .values({ id: 's', userId: user.id, expiresAt: hours(2) });
    const config = configWith({});
    const businessNow = hours(72);
    await runDueJobs(businessNow, { config, systemNow: real });
    await runDueJobs(businessNow, { config, systemNow: real });
    const cleanups = await getDb()
      .select({ n: count() })
      .from(scheduledJobs)
      .where(eq(scheduledJobs.type, CLEANUP_JOB));
    expect(cleanups[0]!.n).toBe(1);
    expect(await getDb().select().from(sessions)).toHaveLength(1);
  });
});

describe('/api/jobs/run', () => {
  const http = () => configWith({ JOBS_DRIVER: 'http', CRON_SECRET });

  it('accepts only the exact bearer secret', () => {
    expect(isAuthorizedCron(`Bearer ${CRON_SECRET}`, CRON_SECRET)).toBe(true);
    expect(isAuthorizedCron(`Bearer ${CRON_SECRET}x`, CRON_SECRET)).toBe(false);
    expect(isAuthorizedCron(CRON_SECRET, CRON_SECRET)).toBe(false);
    expect(isAuthorizedCron(null, CRON_SECRET)).toBe(false);
    expect(isAuthorizedCron('Bearer ', undefined)).toBe(false);
  });

  it('runs the due jobs with the right secret', async () => {
    const response = await handleJobsRun(
      request({ authorization: `Bearer ${CRON_SECRET}` }),
      http(),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, done: 1, more: false });
  });

  it('refuses a missing or wrong secret without running anything', async () => {
    for (const headers of [{}, { authorization: 'Bearer wrong' }] as Record<string, string>[]) {
      const response = await handleJobsRun(request(headers), http());
      expect(response.status).toBe(401);
    }
    expect(await getDb().select().from(scheduledJobs)).toEqual([]);
  });

  it('does not exist with JOBS_DRIVER=worker (the worker runs the jobs)', async () => {
    const config = configWith({ JOBS_DRIVER: 'worker', CRON_SECRET });
    const response = await handleJobsRun(
      request({ authorization: `Bearer ${CRON_SECRET}` }),
      config,
    );
    expect(response.status).toBe(404);
  });

  it('limits calls per IP', async () => {
    const config = http();
    const fixed = { 'x-forwarded-for': '198.51.100.250' };
    let last = 0;
    for (let i = 0; i < 31; i++) {
      last = (
        await handleJobsRun(
          new Request('http://localhost/api/jobs/run', { headers: fixed }),
          config,
        )
      ).status;
    }
    expect(last).toBe(429);
  });

  it('is wired to GET and POST (test env uses the worker driver: 404)', async () => {
    expect((await jobsGet(request())).status).toBe(404);
    expect((await jobsPost(request({}, 'POST'))).status).toBe(404);
  });
});
