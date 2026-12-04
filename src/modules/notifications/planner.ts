import { appointmentSubject, type AppointmentChange } from '@/modules/scheduling/changes';
import {
  getSchedulingSettings,
  type SchedulingSettings,
} from '@/modules/settings/scheduling-settings';
import type { DbOrTx } from '@/shared/db/types';
import { cancelPendingJobs, enqueueJob } from '@/shared/jobs/queue';
import { addDays, localToInstant, toLocalDate } from '@/shared/time/zoned';
import type { AppointmentMessageKind } from './templates';

/**
 * Which messages an appointment change causes, written as jobs in the change's own transaction
 * (outbox, CLAUDE.md section 5): if the change rolls back, so do its jobs; if it commits, they
 * exist. The text is only written when the job runs, from the appointment as it is then.
 */

export const APPOINTMENT_MESSAGE_JOB = 'notifications.appointment_message';

/** Sources whose new appointments get a "booked" message. An imported agenda is already known. */
const ANNOUNCED_SOURCES = new Set(['public', 'panel']);

/** When each reminder is due for an appointment starting at `startsAt`. Pure. */
export function reminderTimes(
  startsAt: Date,
  settings: Pick<SchedulingSettings, 'reminderDayBeforeHour' | 'reminderHoursBefore'>,
): Record<'reminder_day_before' | 'reminder_hours_before', Date> {
  const dayBefore = addDays(toLocalDate(startsAt), -1);
  return {
    reminder_day_before: localToInstant(dayBefore, settings.reminderDayBeforeHour * 60),
    reminder_hours_before: new Date(
      startsAt.getTime() - settings.reminderHoursBefore * 60 * 60_000,
    ),
  };
}

/**
 * The job's key: one message per appointment, kind and start time. Moving the appointment gives
 * new keys (new reminders); repeating the same change gives the same keys (nothing new).
 */
export function messageJobKey(appointmentId: string, kind: AppointmentMessageKind, startsAt: Date) {
  return `${appointmentSubject(appointmentId)}:${kind}:${startsAt.toISOString()}`;
}

async function enqueueMessage(
  appointmentId: string,
  kind: AppointmentMessageKind,
  startsAt: Date,
  runAt: Date,
  tx: DbOrTx,
): Promise<void> {
  await enqueueJob(
    {
      type: APPOINTMENT_MESSAGE_JOB,
      payload: { appointmentId, kind, startsAt: startsAt.toISOString() },
      runAt,
      idempotencyKey: messageJobKey(appointmentId, kind, startsAt),
      subject: appointmentSubject(appointmentId),
    },
    tx,
  );
}

/** Reminders still in the future; one whose time already passed is not sent late. */
async function planReminders(
  appointment: { id: string; startsAt: Date },
  now: Date,
  tx: DbOrTx,
): Promise<void> {
  const times = reminderTimes(appointment.startsAt, await getSchedulingSettings(tx));
  for (const [kind, runAt] of Object.entries(times) as [AppointmentMessageKind, Date][]) {
    if (runAt > now && runAt < appointment.startsAt) {
      await enqueueMessage(appointment.id, kind, appointment.startsAt, runAt, tx);
    }
  }
}

/** Call inside the transaction that writes the change. */
export async function planAppointmentMessages(
  change: AppointmentChange,
  now: Date,
  tx: DbOrTx,
): Promise<void> {
  const { appointment } = change;
  const subject = appointmentSubject(appointment.id);
  switch (change.kind) {
    case 'created':
      await planReminders(appointment, now, tx);
      if (ANNOUNCED_SOURCES.has(appointment.source)) {
        await enqueueMessage(appointment.id, 'booking_confirmation', appointment.startsAt, now, tx);
      }
      return;
    case 'rescheduled':
      // Everything planned for the old time goes; the new time gets its own messages.
      await cancelPendingJobs(subject, tx);
      await planReminders(appointment, now, tx);
      await enqueueMessage(appointment.id, 'reschedule_notice', appointment.startsAt, now, tx);
      return;
    case 'cancelled':
      // Nothing left to remind or announce, except the cancellation itself.
      await cancelPendingJobs(subject, tx);
      await enqueueMessage(appointment.id, 'cancellation_notice', appointment.startsAt, now, tx);
      return;
    case 'closed':
      await cancelPendingJobs(subject, tx);
      return;
  }
}
