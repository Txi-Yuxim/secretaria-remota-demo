import { appointmentSubject, type AppointmentChange } from '@/modules/scheduling/changes';
import type { Appointment } from '@/modules/scheduling/schema';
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

/** What the message keys need from the appointment: its id, time and how often it moved. */
type PlannedAppointment = Pick<Appointment, 'id' | 'startsAt' | 'rescheduleCount'>;

/**
 * The job's key: one message per appointment, kind, start time and version (how many times it
 * was rescheduled). Every move is a new version, so each one gets its own notice and reminders,
 * even when the appointment comes back to a time it had before (A→B→A→B). Repeating the same
 * write of the same version gives the same keys (nothing new).
 */
export function messageJobKey(appointment: PlannedAppointment, kind: AppointmentMessageKind) {
  const { id, startsAt, rescheduleCount } = appointment;
  return `${appointmentSubject(id)}:${kind}:${startsAt.toISOString()}:v${rescheduleCount}`;
}

async function enqueueMessage(
  appointment: PlannedAppointment,
  kind: AppointmentMessageKind,
  runAt: Date,
  tx: DbOrTx,
): Promise<void> {
  await enqueueJob(
    {
      type: APPOINTMENT_MESSAGE_JOB,
      payload: {
        appointmentId: appointment.id,
        kind,
        startsAt: appointment.startsAt.toISOString(),
      },
      runAt,
      idempotencyKey: messageJobKey(appointment, kind),
      subject: appointmentSubject(appointment.id),
    },
    tx,
  );
}

/** Reminders still in the future; one whose time already passed is not sent late. */
async function planReminders(
  appointment: PlannedAppointment,
  now: Date,
  tx: DbOrTx,
): Promise<void> {
  const times = reminderTimes(appointment.startsAt, await getSchedulingSettings(tx));
  for (const [kind, runAt] of Object.entries(times) as [AppointmentMessageKind, Date][]) {
    if (runAt > now && runAt < appointment.startsAt) {
      await enqueueMessage(appointment, kind, runAt, tx);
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
        await enqueueMessage(appointment, 'booking_confirmation', now, tx);
      }
      return;
    case 'rescheduled':
      // Everything planned for the old time goes; the new time gets its own messages.
      await cancelPendingJobs(subject, tx);
      await planReminders(appointment, now, tx);
      await enqueueMessage(appointment, 'reschedule_notice', now, tx);
      return;
    case 'cancelled':
      // Nothing left to remind or announce, except the cancellation itself.
      await cancelPendingJobs(subject, tx);
      await enqueueMessage(appointment, 'cancellation_notice', now, tx);
      return;
    case 'closed':
      await cancelPendingJobs(subject, tx);
      return;
  }
}
