import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { recordAudit, type AuditActor } from '@/modules/audit/audit';
import { getDb } from '@/shared/db/client';
import type { DbOrTx } from '@/shared/db/types';
import { settings } from './schema';

export const SCHEDULING_SETTINGS_KEY = 'scheduling';

/**
 * Scheduling rules the doctor can change. The defaults are placeholders until she decides
 * (CLAUDE.md, section 14, "Regras da agenda"). Only the doctor edits them (Configurações).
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
  /** Hour of the day before (local time) when the first reminder goes out. */
  reminderDayBeforeHour: z.number().int().min(0).max(23).default(18),
  /** How many hours before the start the second reminder goes out. */
  reminderHoursBefore: z.number().int().min(1).max(12).default(3),
  /** How long a person on the waiting list has to accept a freed time. */
  waitlistOfferMinutes: z
    .number()
    .int()
    .min(15)
    .max(24 * 60)
    .default(120),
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

/** One editable rule, as the settings screen shows it. Limits mirror the schema above. */
export interface SchedulingSettingField {
  key: keyof SchedulingSettings;
  label: string;
  unit: string;
  min: number;
  max: number;
  hint: string;
}

export const SCHEDULING_SETTING_FIELDS: readonly SchedulingSettingField[] = [
  {
    key: 'minAdvanceMinutes',
    label: 'Antecedência mínima para marcar',
    unit: 'minutos',
    min: 0,
    max: 60 * 24 * 30,
    hint: 'Ex.: 120 = ninguém marca para daqui a menos de 2 horas.',
  },
  {
    key: 'maxAdvanceDays',
    label: 'Antecedência máxima para marcar',
    unit: 'dias',
    min: 1,
    max: 365,
    hint: 'Até quantos dias à frente a agenda fica aberta.',
  },
  {
    key: 'bufferMinutes',
    label: 'Intervalo entre consultas',
    unit: 'minutos',
    min: 0,
    max: 240,
    hint: 'Tempo livre mantido antes e depois de cada consulta.',
  },
  {
    key: 'slotStepMinutes',
    label: 'Horários oferecidos a cada',
    unit: 'minutos',
    min: 5,
    max: 240,
    hint: 'Ex.: 30 oferece 08:00, 08:30, 09:00…',
  },
  {
    key: 'cancelDeadlineHours',
    label: 'Prazo para cancelar ou remarcar sem custo',
    unit: 'horas antes',
    min: 0,
    max: 24 * 30,
    hint: 'Depois dele, o link do paciente não cancela nem remarca: ele fala com o consultório.',
  },
  {
    key: 'maxReschedules',
    label: 'Remarcações permitidas pelo paciente',
    unit: 'vezes por consulta',
    min: 0,
    max: 10,
    hint: 'Pelo link. A equipe continua podendo remarcar pelo painel.',
  },
  {
    key: 'reminderDayBeforeHour',
    label: 'Lembrete da véspera, às',
    unit: 'horas',
    min: 0,
    max: 23,
    hint: 'Ex.: 18 = o lembrete sai às 18:00 do dia anterior. Vale para consultas marcadas ou remarcadas depois da mudança; os lembretes já programados não mudam.',
  },
  {
    key: 'reminderHoursBefore',
    label: 'Segundo lembrete, antes da consulta',
    unit: 'horas',
    min: 1,
    max: 12,
    hint: 'Ex.: 3 = o lembrete sai 3 horas antes do horário. Vale para consultas marcadas ou remarcadas depois da mudança; os lembretes já programados não mudam.',
  },
  {
    key: 'waitlistOfferMinutes',
    label: 'Prazo para aceitar um horário da lista de espera',
    unit: 'minutos',
    min: 15,
    max: 24 * 60,
    hint: 'Sem resposta nesse prazo, o horário é oferecido à próxima pessoa da fila.',
  },
];

/** The settings form, field by field, with pt-BR messages. Pure: strings in, rules out. */
export function parseSchedulingSettingsForm(
  fields: Record<string, string | undefined>,
): { ok: true; value: SchedulingSettings } | { ok: false; error: string } {
  const value: Partial<SchedulingSettings> = {};
  for (const field of SCHEDULING_SETTING_FIELDS) {
    const raw = (fields[field.key] ?? '').trim();
    const number = Number(raw);
    if (raw === '' || !/^\d+$/.test(raw) || number < field.min || number > field.max) {
      return {
        ok: false,
        error: `${field.label}: use um número inteiro de ${field.min} a ${field.max} (${field.unit}).`,
      };
    }
    value[field.key] = number;
  }
  return { ok: true, value: schedulingSettingsSchema.parse(value) };
}
