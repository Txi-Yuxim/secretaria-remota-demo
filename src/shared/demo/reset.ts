import { eq, sql } from 'drizzle-orm';
import { recordAudit, type AuditActor } from '@/modules/audit/audit';
import { settings } from '@/modules/settings/schema';
import type { AppConfig } from '../config/env';
import { getDb } from '../db/client';
import { hasNonDemoUsers, readDatabaseMode } from '../db/mode';
import type { DbOrTx } from '../db/types';
import { logger } from '../logger';
import { seedExampleData } from './example-data';
import { seedDemo } from './seed';

/**
 * "Restaurar demonstração" and the daily reset (CLAUDE.md, section 15): erases everything the
 * visitors did and writes the seed again, in one transaction. Only with DEMO_MODE=true.
 *
 * Kept: the fictitious users and their sessions (whoever presses the button stays signed in) and
 * the request-limit counters (a reset must never lift a limit). Everything else, the simulated
 * clock included (`settings.demo_clock`), goes back to the seed: business time is real time again.
 *
 * It only runs on a database marked "demo" (`database_mode`, written by the seed and never
 * emptied here) and without users other than the fictitious ones: no path of the app creates
 * users, so such a user means this is not a demo database (a demo deployed with the production
 * DATABASE_URL, for example). Otherwise it refuses, logs an error and erases nothing. It never
 * deletes a user.
 */

/** Tables a reset never empties. */
export const DEMO_RESET_KEEP_TABLES: readonly string[] = [
  'users',
  'sessions',
  'rate_limits',
  'database_mode',
];

/** Real time between two resets, for everyone together (the button is public in the demo). */
export const DEMO_RESET_MIN_INTERVAL_MS = 60_000;

const DEMO_RESET_KEY = 'demo_reset';

export type DemoResetResult =
  | { ok: true }
  | { ok: false; reason: 'too_soon'; retryAfterSeconds: number }
  | { ok: false; reason: 'not_demo_database' };

function lastResetOf(value: unknown): number | null {
  const at = (value as { resetAt?: unknown } | undefined)?.resetAt;
  const time = typeof at === 'string' ? Date.parse(at) : NaN;
  return Number.isFinite(time) ? time : null;
}

export async function resetDemo(
  config: AppConfig,
  systemNow: Date,
  actor: AuditActor = { type: 'system' },
  db: DbOrTx = getDb(),
): Promise<DemoResetResult> {
  if (!config.demoMode) throw new Error('The demo reset only runs with DEMO_MODE=true');
  return db.transaction(async (tx) => {
    // One reset at a time; the second one sees the first's time and waits.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('demo:reset', 0))`);
    const mode = await readDatabaseMode(tx);
    if (mode !== 'demo') {
      logger.error('demo reset refused: not a demo database', { reason: 'mode', mode });
      return { ok: false, reason: 'not_demo_database' };
    }
    if (await hasNonDemoUsers(tx)) {
      logger.error('demo reset refused: not a demo database', { reason: 'non_demo_users' });
      return { ok: false, reason: 'not_demo_database' };
    }
    const [last] = await tx
      .select({ value: settings.value })
      .from(settings)
      .where(eq(settings.key, DEMO_RESET_KEY));
    const lastAt = lastResetOf(last?.value);
    if (lastAt !== null) {
      const wait = lastAt + DEMO_RESET_MIN_INTERVAL_MS - systemNow.getTime();
      if (wait > 0)
        return { ok: false, reason: 'too_soon', retryAfterSeconds: Math.ceil(wait / 1000) };
    }

    const { rows } = await tx.execute<{ tablename: string }>(
      sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
    );
    const wiped = rows
      .map((row) => row.tablename)
      .filter((name) => !DEMO_RESET_KEEP_TABLES.includes(name));
    if (wiped.length > 0) {
      const list = sql.join(
        wiped.map((name) => sql.identifier(name)),
        sql`, `,
      );
      await tx.execute(sql`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
    }
    await seedDemo(tx, config);
    // The clock offset is gone with `settings`: the example agenda starts from real time.
    await seedExampleData(tx, config, systemNow);
    await tx.insert(settings).values({
      key: DEMO_RESET_KEY,
      value: { resetAt: systemNow.toISOString() },
    });
    await recordAudit({ actor, action: 'demo.reset', entityType: 'demo' }, tx);
    return { ok: true };
  });
}
