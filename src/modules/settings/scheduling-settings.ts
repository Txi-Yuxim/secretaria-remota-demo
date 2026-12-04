import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { recordAudit, type AuditActor } from '@/modules/audit/audit';
import { getDb } from '@/shared/db/client';
import type { DbOrTx } from '@/shared/db/types';
import { settings } from './schema';

export const SCHEDULING_SETTINGS_KEY = 'scheduling';

/**
 * Scheduling rules the doctor can change. The defaults are placeholders until she decides
 * (CLAUDE.md, section 14, "Regras da agenda"); the edit screen arrives in D2.
 */
export const schedulingSettingsSchema = z.object({
  /** Earliest a new booking may start, counted from now. */
  minAdvanceMinutes: z
    .number()
    .int()
    .min(0)
    .max(60 * 24 * 30)
    .default(120),
  /** Latest a new booking may start, counted from now. */
  maxAdvanceDays: z.number().int().min(1).max(365).default(60),
  /** Free time kept before and after every appointment. */
  bufferMinutes: z.number().int().min(0).max(240).default(10),
  /** Distance between the possible start times offered inside an opening window. */
  slotStepMinutes: z.number().int().min(5).max(240).default(30),
  /** Until how many hours before the start a patient may cancel or reschedule free of charge. */
  cancelDeadlineHours: z
    .number()
    .int()
    .min(0)
    .max(24 * 30)
    .default(24),
  /** How many times a patient may reschedule one appointment by themselves. */
  maxReschedules: z.number().int().min(0).max(10).default(2),
});

export type SchedulingSettings = z.infer<typeof schedulingSettingsSchema>;

export const DEFAULT_SCHEDULING_SETTINGS: SchedulingSettings = schedulingSettingsSchema.parse({});

/** The stored rules, with defaults for anything missing. A broken row falls back to defaults. */
export async function getSchedulingSettings(db: DbOrTx = getDb()): Promise<SchedulingSettings> {
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, SCHEDULING_SETTINGS_KEY));
  const parsed = schedulingSettingsSchema.safeParse(row?.value ?? {});
  return parsed.success ? parsed.data : DEFAULT_SCHEDULING_SETTINGS;
}

export async function saveSchedulingSettings(
  input: Partial<SchedulingSettings>,
  actor: AuditActor,
  db: DbOrTx = getDb(),
): Promise<SchedulingSettings> {
  return db.transaction(async (tx) => {
    const value = schedulingSettingsSchema.parse({
      ...(await getSchedulingSettings(tx)),
      ...input,
    });
    const updatedBy = actor.type === 'user' ? actor.userId : null;
    await tx
      .insert(settings)
      .values({ key: SCHEDULING_SETTINGS_KEY, value, updatedBy })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value, updatedBy, updatedAt: new Date() },
      });
    await recordAudit(
      {
        actor,
        action: 'settings.updated',
        entityType: 'settings',
        entityId: SCHEDULING_SETTINGS_KEY,
      },
      tx,
    );
    return value;
  });
}
