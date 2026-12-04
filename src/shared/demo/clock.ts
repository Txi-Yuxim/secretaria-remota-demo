import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { settings } from '@/modules/settings/schema';
import type { AppConfig } from '../config/env';
import { getDb } from '../db/client';
import type { DbOrTx } from '../db/types';

/**
 * The demo's simulated clock (CLAUDE.md, section 15, "Avançar o tempo"). With DEMO_MODE=true,
 * business time (agenda, links, reminders, waiting list) is real time plus an offset kept in
 * `settings`, so every serverless instance sees the same time. Sessions and request limits keep
 * real time. Outside the demo the offset is never read: business time is real time.
 */

export const DEMO_CLOCK_KEY = 'demo_clock';

/** How far one press may move the clock. */
export const DEMO_CLOCK_STEPS = {
  '1h': { ms: 60 * 60_000, label: '+1 hora' },
  '6h': { ms: 6 * 60 * 60_000, label: '+6 horas' },
  '1d': { ms: 24 * 60 * 60_000, label: '+1 dia' },
} as const;
export type DemoClockStep = keyof typeof DEMO_CLOCK_STEPS;

export function isDemoClockStep(value: unknown): value is DemoClockStep {
  return typeof value === 'string' && Object.hasOwn(DEMO_CLOCK_STEPS, value);
}

/** The clock never runs more than this ahead of real time; "Voltar ao horário real" resets it. */
export const DEMO_CLOCK_MAX_OFFSET_MS = 30 * 24 * 60 * 60_000;

/** Minimum real time between two changes of the clock, for everyone together. */
export const DEMO_CLOCK_MIN_INTERVAL_MS = 10_000;

const stateSchema = z.object({
  offsetMs: z.number().int().min(0).max(DEMO_CLOCK_MAX_OFFSET_MS).default(0),
  /** Real time of the last change. */
  changedAt: z.iso.datetime().nullable().default(null),
});
type DemoClockState = z.infer<typeof stateSchema>;

function parseState(value: unknown): DemoClockState {
  const parsed = stateSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : { offsetMs: 0, changedAt: null };
}

export async function getDemoClockOffset(db: DbOrTx = getDb()): Promise<number> {
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, DEMO_CLOCK_KEY));
  return parseState(row?.value).offsetMs;
}

/** Business "now": real time, plus the simulated offset in the demo. */
export async function appNow(
  config: Pick<AppConfig, 'demoMode'>,
  db: DbOrTx = getDb(),
  systemNow: Date = new Date(),
): Promise<Date> {
  if (!config.demoMode) return systemNow;
  return new Date(systemNow.getTime() + (await getDemoClockOffset(db)));
}

export type DemoClockChange =
  | { ok: true; now: Date; offsetMs: number }
  | { ok: false; reason: 'too_soon'; retryAfterSeconds: number }
  | { ok: false; reason: 'max_offset' };

/**
 * Moves the simulated clock (forward by `step`, or back to real time with `reset`). One change at
 * a time for everyone: the row is locked, and a change less than DEMO_CLOCK_MIN_INTERVAL_MS after
 * the previous one is refused.
 */
export async function changeDemoClock(
  change: { step: DemoClockStep } | { reset: true },
  config: Pick<AppConfig, 'demoMode'>,
  systemNow: Date,
  db: DbOrTx = getDb(),
): Promise<DemoClockChange> {
  if (!config.demoMode) throw new Error('The simulated clock only exists with DEMO_MODE=true');
  return db.transaction(async (tx) => {
    await tx
      .insert(settings)
      .values({ key: DEMO_CLOCK_KEY, value: { offsetMs: 0, changedAt: null } })
      .onConflictDoNothing();
    const [row] = await tx
      .select({ value: settings.value })
      .from(settings)
      .where(eq(settings.key, DEMO_CLOCK_KEY))
      .for('update');
    const state = parseState(row?.value);

    if (state.changedAt) {
      const wait =
        new Date(state.changedAt).getTime() + DEMO_CLOCK_MIN_INTERVAL_MS - systemNow.getTime();
      if (wait > 0)
        return { ok: false, reason: 'too_soon', retryAfterSeconds: Math.ceil(wait / 1000) };
    }
    const offsetMs = 'reset' in change ? 0 : state.offsetMs + DEMO_CLOCK_STEPS[change.step].ms;
    if (offsetMs > DEMO_CLOCK_MAX_OFFSET_MS) return { ok: false, reason: 'max_offset' };

    await tx
      .update(settings)
      .set({
        value: { offsetMs, changedAt: systemNow.toISOString() } satisfies DemoClockState,
        updatedAt: sql`now()`,
      })
      .where(eq(settings.key, DEMO_CLOCK_KEY));
    return { ok: true, now: new Date(systemNow.getTime() + offsetMs), offsetMs };
  });
}
