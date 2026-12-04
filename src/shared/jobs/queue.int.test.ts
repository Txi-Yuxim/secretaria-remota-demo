import { count, eq, sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { settings } from '@/modules/settings/schema';
import { getDb } from '../db/client';
import { fixedClock } from '../clock';
import {
  cancelPendingJobs,
  enqueueJob,
  processDueJobs,
  retryDelayMs,
  type JobHandler,
  type JobSpec,
} from './queue';
import { scheduledJobs } from './schema';

const t0 = new Date('2026-12-07T12:00:00Z');
const later = (minutes: number) => new Date(t0.getTime() + minutes * 60_000);
// A fake clock: every run gets its `now` from here, never from the machine.
const clock = (at: Date) => fixedClock(at).now();

function job(key: string, runAt: Date, extra: Partial<JobSpec> = {}): JobSpec {
  return { type: 'test.echo', payload: { key }, runAt, idempotencyKey: key, ...extra };
}

async function jobRow(key: string) {
  const [row] = await getDb()
    .select()
    .from(scheduledJobs)
    .where(eq(scheduledJobs.idempotencyKey, key));
  return row!;
}

function recorder() {
  const seen: string[] = [];
  const handler: JobHandler = async (j) => {
    seen.push(String(j.payload.key));
  };
  return { seen, handlers: { 'test.echo': handler } };
}

describe('enqueueJob', () => {
  it('is idempotent by key: the same key twice is one job', async () => {
    await enqueueJob(job('a', later(10)), getDb());
    await enqueueJob(job('a', later(20)), getDb());
    const [row] = await getDb().select({ n: count() }).from(scheduledJobs);
    expect(row!.n).toBe(1);
    expect((await jobRow('a')).runAt).toEqual(later(10));
  });

  it('brings a cancelled job back with the new time, and leaves done jobs alone', async () => {
    await enqueueJob(job('c', later(10), { subject: 's' }), getDb());
    expect(await cancelPendingJobs('s', getDb())).toBe(1);
    expect((await jobRow('c')).status).toBe('cancelled');
    await enqueueJob(job('c', later(30), { subject: 's' }), getDb());
    expect(await jobRow('c')).toMatchObject({ status: 'pending', runAt: later(30), attempts: 0 });

    const { handlers } = recorder();
    await processDueJobs(clock(later(30)), { handlers });
    await enqueueJob(job('c', later(60)), getDb());
    expect(await jobRow('c')).toMatchObject({ status: 'done', runAt: later(30) });
  });

  it('cancels only the pending jobs of a subject, optionally by type', async () => {
    await enqueueJob(job('x1', later(10), { subject: 'x' }), getDb());
    await enqueueJob(job('x2', later(10), { subject: 'x', type: 'other' }), getDb());
    await enqueueJob(job('y1', later(10), { subject: 'y' }), getDb());
    expect(await cancelPendingJobs('x', getDb(), { types: ['other'] })).toBe(1);
    expect((await jobRow('x1')).status).toBe('pending');
    expect((await jobRow('x2')).status).toBe('cancelled');
    expect((await jobRow('y1')).status).toBe('pending');
  });
});

describe('processDueJobs(now) with a fake clock', () => {
  it('runs only what is due at `now`, oldest first, once', async () => {
    await enqueueJob(job('second', later(20)), getDb());
    await enqueueJob(job('first', later(10)), getDb());
    await enqueueJob(job('future', later(90)), getDb());
    const { seen, handlers } = recorder();

    expect(await processDueJobs(clock(later(5)), { handlers })).toMatchObject({ done: 0 });
    expect(seen).toEqual([]);

    const result = await processDueJobs(clock(later(30)), { handlers });
    expect(result).toEqual({ done: 2, retried: 0, failed: 0, more: false });
    expect(seen).toEqual(['first', 'second']);

    await processDueJobs(clock(later(30)), { handlers });
    expect(seen).toEqual(['first', 'second']);
    expect((await jobRow('first')).status).toBe('done');
    expect((await jobRow('future')).status).toBe('pending');
  });

  it('retries a failing job later (backoff in business time), then gives up', async () => {
    await enqueueJob(job('flaky', t0, { maxAttempts: 2 }), getDb());
    const handlers = {
      'test.echo': async () => {
        throw new Error('provider down for +5500900000001');
      },
    };
    expect(await processDueJobs(clock(t0), { handlers })).toMatchObject({ retried: 1 });
    const first = await jobRow('flaky');
    expect(first).toMatchObject({ status: 'pending', attempts: 1 });
    expect(first.runAt).toEqual(new Date(t0.getTime() + retryDelayMs(1)));
    // Only the error's class is stored, never its text.
    expect(first.lastError).toBe('Error');

    // Not due again until the backoff passes.
    expect(await processDueJobs(clock(later(0.5)), { handlers })).toMatchObject({ retried: 0 });
    expect(await processDueJobs(clock(later(5)), { handlers })).toMatchObject({ failed: 1 });
    expect(await jobRow('flaky')).toMatchObject({ status: 'failed', attempts: 2 });
  });

  it('rolls back what a failing handler wrote, but keeps the attempt', async () => {
    await enqueueJob(job('writes', t0, { maxAttempts: 1 }), getDb());
    await processDueJobs(clock(t0), {
      handlers: {
        'test.echo': async (_job, { tx }) => {
          await tx.insert(settings).values({ key: 'written-by-handler', value: {} });
          throw new Error('after writing');
        },
      },
    });
    expect(await getDb().select().from(settings)).toEqual([]);
    expect((await jobRow('writes')).status).toBe('failed');
  });

  it('fails a job whose type has no handler', async () => {
    await enqueueJob(job('unknown', t0, { type: 'nobody.knows', maxAttempts: 1 }), getDb());
    expect(await processDueJobs(clock(t0), { handlers: {} })).toMatchObject({ failed: 1 });
    expect((await jobRow('unknown')).lastError).toBe('UnknownJobTypeError (unknown_job_type)');
  });

  it('stores and logs only the class and code of a failed query, never its text or parameters', async () => {
    const NAME = 'Paciente Sigiloso Exemplo';
    const TOKEN = 'eyJpIjoidGVzdGUifQ.dG9rZW4tZGUtdGVzdGUtc2lnaWxvc28';
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((line: unknown) => {
      lines.push(String(line));
    });
    try {
      await enqueueJob(job('leaky', t0, { maxAttempts: 1 }), getDb());
      // Fails with "invalid input syntax for type integer: <name>", and the query carries both.
      const leak: JobHandler = async (_job, { tx }) => {
        await tx.execute(sql`select ${NAME}::int as n, ${TOKEN}::text as t`);
      };
      const handlers = { 'test.echo': leak };
      expect(await processDueJobs(clock(t0), { handlers })).toMatchObject({ failed: 1 });
    } finally {
      spy.mockRestore();
    }
    const { lastError } = await jobRow('leaky');
    expect(lastError).toMatch(/\(22P02\)$/);
    expect(lines.length).toBeGreaterThan(0);
    for (const text of [lastError ?? '', ...lines]) {
      expect(text).not.toContain(NAME);
      expect(text).not.toContain(TOKEN);
      expect(text).not.toMatch(/select|params/i);
    }
  });

  it('stops at the job limit and at the time budget, saying there is more', async () => {
    for (const key of ['j1', 'j2', 'j3']) await enqueueJob(job(key, t0), getDb());
    const { seen, handlers } = recorder();
    expect(await processDueJobs(clock(t0), { handlers, maxJobs: 2 })).toMatchObject({
      done: 2,
      more: true,
    });
    let elapsed = 0;
    const result = await processDueJobs(clock(t0), {
      handlers,
      timeBudgetMs: 100,
      elapsedMs: () => (elapsed += 200),
    });
    expect(result).toMatchObject({ done: 0, more: true });
    expect(await processDueJobs(clock(t0), { handlers })).toMatchObject({ done: 1, more: false });
    expect(seen).toEqual(['j1', 'j2', 'j3']);
  });

  it('two runners at once never run the same job (FOR UPDATE SKIP LOCKED)', async () => {
    const keys = Array.from({ length: 12 }, (_, i) => `p${i}`);
    for (const key of keys) await enqueueJob(job(key, t0), getDb());
    const seen: string[] = [];
    const handlers = {
      'test.echo': async (j: { payload: Record<string, unknown> }) => {
        await new Promise((resolve) => setTimeout(resolve, 15));
        seen.push(String(j.payload.key));
      },
    };
    const [a, b] = await Promise.all([
      processDueJobs(clock(t0), { handlers }),
      processDueJobs(clock(t0), { handlers }),
    ]);
    expect(a.done + b.done).toBe(keys.length);
    expect(a.done).toBeGreaterThan(0);
    expect(b.done).toBeGreaterThan(0);
    expect([...seen].sort()).toEqual([...keys].sort());
  });
});
